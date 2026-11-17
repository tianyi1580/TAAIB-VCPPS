const Companies = require('../models/Companies');
const Users = require('../models/Users');
const SimulationHistory = require('../models/SimulationHistory');
const Vcpps = require('../models/Vcpps');
const CurrentPlan = require('../models/CurrentPlan');
const {
    MAX_INLINE_BYTES,
    savePayloadToGridFS,
    loadPayloadFromGridFS,
    deletePayloadFromGridFS,
    offloadHeavyFieldsIfNeeded,
} = require('../lib/simulationPayloadStore');
const {
    buildSimulationHistoryFilter,
    buildLegacyVcppsFilter,
    partitionLegacyVcpps,
    buildVcppsStatusMap,
} = require('../lib/simulationListHelpers');
const { deleteSimulation } = require('../services/simulationDeleteService');
const jwt = require("jsonwebtoken");
const axios = require('axios');
const {decode} = require("jsonwebtoken");
const { getAuthContext } = require('../subscription/middleware/subscriptionAuth');
const KEYCLOAK_URL = 'https://keycloak.tiemac.com';
const REALM = 'TAAIBRealm';
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSWORD = 'admin'; // <-- replace with actual admin password
const CLIENT_ID = 'admin-cli';

const TOKEN_URL = `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`;

async function resolveScopedUserId(req, providedUserId) {
    const auth = req.auth || await getAuthContext(req);
    // Always prefer JWT subject — mismatched body userID used to throw and become a 500
    if (auth?.userId) {
        if (providedUserId && auth.userId !== providedUserId) {
            console.warn('[resolveScopedUserId] body userID ignored; using JWT sub');
        }
        return auth.userId;
    }
    return providedUserId || null;
}

const verifyuser = async (req, res) => {

    const getBaseDomain = (email) => {
        if (!email.includes('@')) return null;

        const domainPart = email.split('@')[1]; // e.g., "example.co.in"
        const domainName = domainPart.split('.')[0]; // e.g., "example"

        return domainName;
    };

    const {email} = req.body;

    if (!email) return res.status(500).json({status: false, message: 'Email is required'});

    const company_name = getBaseDomain(email);

    try {


        const company = await Companies.findOne({company_name});

        if (!company) {

            const company = new Companies({company_name});
            await company.save();

            const user = new Users({user_email: email, company_id: company._id});
            await user.save();

            return res.status(200).json({status: true, company: company});


        } else {
            const user = await Users.findOne({user_email: email});

            if (user) {
                return res.status(200).json({status: true, company: company});
            } else {
                const user = new Users({user_email: email, company_id: company._id});
                await user.save();
                return res.status(200).json({status: true, company: company});
            }
        }


    } catch (err) {
        res.status(500).json({status: false, message: err.message});
    }

}

async function migrateUserSimulationCompanyIds(userId, nextCompanyId, previousCompanyIds = []) {
    if (!userId || !nextCompanyId || !previousCompanyIds.length) return 0;
    const nextId = String(nextCompanyId);
    const oldIds = [...new Set(previousCompanyIds.map((id) => String(id)).filter((id) => id && id !== nextId))];
    if (!oldIds.length) return 0;
    const result = await SimulationHistory.updateMany(
        { userID: userId, companyID: { $in: oldIds } },
        { $set: { companyID: nextId } },
    );
    if (result.modifiedCount > 0) {
        console.info('[verifyusernew] migrated simulation records to tenant company', {
            userId,
            nextCompanyId: nextId,
            previousCompanyIds: oldIds,
            modifiedCount: result.modifiedCount,
        });
    }
    return result.modifiedCount || 0;
}

const verifyusernew = async (req, res) => {
    const { email, azureToken, userId } = req.body;
    /* let decoded = "";

     let subID="";
     if (azureToken && azureToken != "") {
         const raw = Buffer.from(azureToken, 'base64').toString('utf-8');
         const [subscriptionId, timestamp, jwtToken] = raw.split(',');

         subID=subscriptionId;
         console.log('Subscription ID:', subscriptionId);
         console.log('Timestamp:', timestamp);
         console.log('JWT Token:', jwtToken);

 // Step 3: Now decode the JWT part only

         const token = decodeURIComponent(jwtToken);

 // Step 4: Decode JWT payload
         decoded = jwt.decode(token);

         console.log('✅ Subscription ID:', subscriptionId);
         console.log('✅ Decoded JWT:', decoded);

     }*/


    if (!email) return res.status(500).json({status: false, message: 'Email is required'});

    try {
        const emailLc = String(email).toLowerCase().trim();

        // Subscription tenant is authoritative — legacy Users rows (email-domain company)
        // must not override org registration companyId on first login after approval.
        try {
            const SubscriptionTenantUser = require('../subscription/models/SubscriptionTenantUser');
            const SubscriptionTenant = require('../subscription/models/SubscriptionTenant');
            const tenantUser = await SubscriptionTenantUser.findOne({
                $or: [
                    { userEmail: emailLc },
                    { userEmail: email },
                ],
                status: { $nin: ['Suspended', 'Deactivated', 'Locked'] },
            }).sort({ updatedAt: -1 });

            let tenant = tenantUser
                ? await SubscriptionTenant.findById(tenantUser.tenantId)
                : await SubscriptionTenant.findOne({
                    $or: [
                        { primaryContactEmail: emailLc },
                        { primaryContactEmail: email },
                    ],
                });

            if (tenant?.companyId) {
                const company = await Companies.findById(tenant.companyId);
                if (company) {
                    const staleUsers = await Users.find({
                        $or: [
                            { user_email: email },
                            { user_email: emailLc },
                        ],
                        company_id: { $ne: String(company._id) },
                    }).select('company_id').lean();

                    if (staleUsers.length) {
                        await migrateUserSimulationCompanyIds(
                            userId,
                            company._id,
                            staleUsers.map((row) => row.company_id),
                        );
                    }

                    // Repair stale legacy Users row pointing at email-domain company
                    await Users.updateMany(
                        {
                            $or: [
                                { user_email: email },
                                { user_email: emailLc },
                            ],
                            company_id: { $ne: String(company._id) },
                        },
                        { $set: { company_id: String(company._id) } }
                    );

                    return res.status(200).json({
                        status: true,
                        company,
                        user: {
                            user_email: emailLc,
                            company_id: company._id,
                            subscriptionLifecycle: tenant.lifecycleStatus,
                        },
                        subscription: {
                            tenantId: String(tenant._id),
                            lifecycleStatus: tenant.lifecycleStatus,
                        },
                        planid: "b7056943-bdcb-46f2-cb4b-d2da31f86011",
                    });
                }
            }
        } catch (subErr) {
            console.warn('[verifyusernew] subscription lookup failed:', subErr.message);
        }

        const user = await Users.findOne({
            $or: [
                { user_email: email },
                { user_email: emailLc },
            ],
        });

        if (user) {
            const company = await Companies.findOne({ _id: user.company_id });
            let subscription = undefined;
            try {
                const { hasAccessExemption } = require('../subscription/services/legacyAccessService');
                const exemption = await hasAccessExemption({
                    companyId: user.company_id,
                    userEmail: emailLc,
                });
                if (exemption.exempt) {
                    subscription = {
                        lifecycleStatus: 'Active',
                        bypass: true,
                        bypassScope: exemption.scope,
                    };
                }
            } catch (exErr) {
                console.warn('[verifyusernew] exemption lookup failed:', exErr.message);
            }
            return res.status(200).json({
                status: true,
                company,
                user,
                subscription,
                planid: "b7056943-bdcb-46f2-cb4b-d2da31f86011",
            });
        }

        return res.status(200).json({ status: false });

    } catch (err) {
        res.status(500).json({status: false, message: err.message});
    }

}
const saveuser = async (req, res) => {
    try {
        const {
            companyName,
            addressLine1,
            addressLine2,
            country,
            state,
            city,
            zipCode,
            phone,
            website,
            notes,
        } = req.body

        const authEmail = req.auth?.email || req.auth?.decoded?.email;
        const authUserId = req.auth?.userId || req.auth?.decoded?.sub;
        const authUsername = req.auth?.decoded?.preferred_username || authEmail;
        const authName = req.auth?.decoded?.name
            || [req.auth?.decoded?.given_name, req.auth?.decoded?.family_name].filter(Boolean).join(' ')
            || authEmail;

        if (!authEmail || !authUserId) {
            return res.status(401).json({ status: false, message: 'Authenticated user context required' });
        }

        // Save the data
        let company = await Companies.findOne({company_name: companyName})

        // 2. If not, create it
        if (!company) {
            company = new Companies({company_name: companyName})
            await company.save()
        }

        const plan = await CurrentPlan.find();


        let roleName = 'level0';

        if (plan && plan.length > 0) {
            roleName = plan[0].plan_name;
        }


        // 3. Now save the user with company._id
        const newUser = new Users({
            user_email: authEmail,
            company_id: company._id,
            user_username: authUsername,
            user_id: authUserId,
            user_name: authName,
            user_address1: addressLine1,
            user_address2: addressLine2,
            user_country: country,
            user_city: city,
            user_state: state,
            user_zipcode: zipCode,
            user_phone: phone,
            user_plan: roleName,
            user_website: website,
            user_notes: notes,
        })

        await newUser.save();


        res.status(200).json({
            status: true,
            message: 'User registered successfully',
            user: newUser,
            company: company
        })


        try {
            const tokenRes = await axios.post(
                TOKEN_URL,
                new URLSearchParams({
                    username: ADMIN_USERNAME,
                    password: ADMIN_PASSWORD,
                    grant_type: 'password',
                    client_id: CLIENT_ID,
                }),
                {
                    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
                }
            );
            const accessToken = tokenRes.data.access_token;


            console.log(`${KEYCLOAK_URL}/admin/realms/${REALM}/users?username=${authUsername}`);
            console.log(accessToken);

            const usersRes = await axios.get(`${KEYCLOAK_URL}/admin/realms/${REALM}/users`, {
                headers: {Authorization: `Bearer ${accessToken}`},
                params: {username: authUsername}
            });


            console.log(usersRes.data);
            if (usersRes.data.length === 0) {
                console.error(`❌ User ${authUsername} not found`);

            }
            const userId = usersRes.data[0].id;

            // Step 3: Get full user object
            const userRes = await axios.get(`${KEYCLOAK_URL}/admin/realms/${REALM}/users/${userId}`, {
                headers: {Authorization: `Bearer ${accessToken}`}
            });
            const user = userRes.data;

            // Step 4: Update emailVerified to true
            user.emailVerified = true;

            // Step 5: Send updated user object
            await axios.put(`${KEYCLOAK_URL}/admin/realms/${REALM}/users/${userId}`, user, {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });

            console.log(`✅ User ${authUsername} marked as verified`);


            // 2. Get all realm roles and find the one matching roleName
            const rolesRes = await axios.get(
                `${KEYCLOAK_URL}/admin/realms/${REALM}/roles`,
                {
                    headers: {Authorization: `Bearer ${accessToken}`},
                }
            );

            console.log(rolesRes.data);

            const role = rolesRes.data.find((r) => r.name === roleName);
            if (!role) {
                console.log(`Role "${roleName}" not found`);
            }
            console.log(role);

            // 3. Assign the role to the user
            const assign = await axios.post(
                `${KEYCLOAK_URL}/admin/realms/${REALM}/users/${authUserId}/role-mappings/realm`,
                [role],
                {
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': 'application/json',
                    },
                }
            );

            console.log(assign.data);
        } catch (error) {
            console.log(error);
        }


    } catch (error) {
        console.error('Error saving user:', error)
        return res.status(500).json({error: 'Internal Server Error'})
    }

}

const savesimulation = async (req, res) => {

    try {
        const { draftId, ...payload } = req.body;
        const scopedUserId = await resolveScopedUserId(req, payload.userID);
        const finalPayload = {
            ...payload,
            userID: scopedUserId,
            isDraft: false,
            draftName: "",
            draftSchemaVersion: payload.draftSchemaVersion || 1,
            payloadFileId: null
        };

        // MongoDB caps a document at 16 MB. For large plants the heavy fields
        // (metadata = full AAS package, simulationData, plcs) push the document
        // past that limit, so offload them to GridFS and keep only a reference.
        const serialized = JSON.stringify(finalPayload);
        if (Buffer.byteLength(serialized, 'utf8') > MAX_INLINE_BYTES) {
            const bundle = {
                metadata: finalPayload.metadata ?? null,
                simulationData: finalPayload.simulationData ?? [],
                plcs: finalPayload.plcs ?? []
            };
            const key = `${finalPayload.simulationSMID || 'sim'}_${Date.now()}`;
            finalPayload.payloadFileId = await savePayloadToGridFS(key, JSON.stringify(bundle));
            finalPayload.metadata = null;
            finalPayload.simulationData = [];
            finalPayload.plcs = [];
        }

        let savedSimulation;
        let previousFileId = null;
        let isNewSimulation = false;
        if (draftId) {
            const existing = await SimulationHistory
                .findOne({ _id: draftId, userID: finalPayload.userID, companyID: finalPayload.companyID })
                .select('isDraft payloadFileId');
            previousFileId = existing?.payloadFileId || null;

            if (existing) {
                isNewSimulation = Boolean(existing.isDraft);
                savedSimulation = await SimulationHistory.findOneAndUpdate(
                    { _id: draftId, userID: finalPayload.userID, companyID: finalPayload.companyID },
                    { $set: finalPayload },
                    { new: true }
                );
            }
        }

        if (!savedSimulation) {
            isNewSimulation = true;
            const simulation = new SimulationHistory(finalPayload);
            savedSimulation = await simulation.save();
        }

        // Drop the superseded GridFS blob from the previous draft version, if any.
        if (previousFileId && previousFileId !== finalPayload.payloadFileId) {
            await deletePayloadFromGridFS(previousFileId);
        }

        res.status(200).json({ status: true, simulation: savedSimulation });
        return { ok: true, newSimulation: isNewSimulation };
    } catch (error) {
        // Surface the real cause server-side. A monolithic plant pushes the whole
        // metadata: aasPackage into one SimulationHistory document, which can exceed
        // MongoDB's 16 MB BSON limit and fail here with HTTP 500.
        console.error('[savesimulation] failed:', {
            name: error?.name,
            code: error?.code,
            message: error?.message,
        });
        res.status(500).json({ status: false, message: error.message });
        return { ok: false };
    }

}

const savesimulationdraft = async (req, res) => {
    try {
        const {
            draftId,
            draftName,
            draftSchemaVersion,
            currentStep,
            steps,
            formData,
            skuTypes,
            plcs,
            userID,
            companyID
        } = req.body;

        const scopedUserId = await resolveScopedUserId(req, userID);

        if (!scopedUserId || !companyID) {
            return res.status(400).json({ status: false, message: "userID and companyID are required" });
        }

        const updatePayload = {
            userID: scopedUserId,
            companyID,
            isDraft: true,
            draftName: draftName || formData?.processName || "Untitled Draft",
            draftSchemaVersion: draftSchemaVersion || 1,
            currentStep: Number.isInteger(currentStep) ? currentStep : 0,
            steps: Array.isArray(steps) ? steps : [],
            simulationName: formData?.processName || "",
            multiplier: formData?.multiplier ?? null,
            productionTime: formData?.productionTime ?? null,
            target: formData?.target ?? null,
            productionTarget: formData?.productionTarget ?? null,
            simulationData: Array.isArray(skuTypes) ? skuTypes : [],
            plcs: Array.isArray(plcs) ? plcs : [],
            metadata: {
                formData: formData || {},
                draftSavedAt: new Date().toISOString()
            },
            payloadFileId: null,
        };

        // Same 16 MB BSON cap as savesimulation. Large plants (P37 + all M3
        // sensors) used to fail here and look like a logout because the save
        // never persisted.
        await offloadHeavyFieldsIfNeeded(updatePayload, `draft_${scopedUserId}`);

        let previousFileId = null;
        let draft;
        if (draftId) {
            let existing = await SimulationHistory
                .findOne({ _id: draftId, userID: scopedUserId, companyID, isDraft: true })
                .select('payloadFileId companyID');
            if (!existing) {
                existing = await SimulationHistory
                    .findOne({ _id: draftId, userID: scopedUserId, isDraft: true })
                    .select('payloadFileId companyID');
            }
            previousFileId = existing?.payloadFileId || null;
            if (existing) {
                draft = await SimulationHistory.findOneAndUpdate(
                    { _id: draftId, userID: scopedUserId, isDraft: true },
                    { $set: updatePayload },
                    { new: true }
                );
            }
        }

        if (!draft) {
            const existingByName = await SimulationHistory
                .findOne({ userID: scopedUserId, companyID, draftName: updatePayload.draftName, isDraft: true })
                .select('payloadFileId');
            if (!previousFileId) previousFileId = existingByName?.payloadFileId || null;
            draft = await SimulationHistory.findOneAndUpdate(
                { userID: scopedUserId, companyID, draftName: updatePayload.draftName, isDraft: true },
                { $set: updatePayload },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            );
        }

        if (previousFileId && previousFileId !== updatePayload.payloadFileId) {
            await deletePayloadFromGridFS(previousFileId);
        }

        return res.status(200).json({
            status: true,
            draft: {
                _id: draft._id,
                draftName: draft.draftName,
                currentStep: draft.currentStep,
                updatedAt: draft.updatedAt,
            },
        });
    } catch (error) {
        console.error('[savesimulationdraft] failed:', {
            name: error?.name,
            code: error?.code,
            message: error?.message,
        });
        return res.status(500).json({ status: false, message: error.message });
    }
}

const getsimulationdrafts = async (req, res) => {
    try {
        const scopedUserId = await resolveScopedUserId(req, req.body.userID);
        const { companyID } = req.body;
        if (!scopedUserId || !companyID) {
            return res.status(400).json({ status: false, message: "userID and companyID are required" });
        }

        const drafts = await SimulationHistory
            .find({ userID: scopedUserId, companyID, isDraft: true })
            .sort({ updatedAt: -1 })
            .select("_id draftName simulationName currentStep steps updatedAt createdAt");

        return res.status(200).json({ status: true, drafts });
    } catch (error) {
        return res.status(500).json({ status: false, message: error.message });
    }
}

// Paged drafts list for Dashboard (server-side pagination)
const getsimulationdraftsPaged = async (req, res) => {
    try {
        const scopedUserId = await resolveScopedUserId(req, req.body?.userID);
        const companyID = req.auth?.companyId || req.body?.companyID || req.body?.companyId || null;
        if (!scopedUserId) {
            return res.status(400).json({ status: false, message: "userID is required" });
        }

        const { page = 1, pageSize = 10 } = req.body || {};
        const safePage = Math.max(1, parseInt(page, 10) || 1);
        const safePageSize = Math.min(100, Math.max(1, parseInt(pageSize, 10) || 10));
        const skip = (safePage - 1) * safePageSize;

        const userFilter = { userID: scopedUserId, isDraft: true };
        let filter = companyID
            ? { ...userFilter, companyID: String(companyID) }
            : userFilter;

        let [total, drafts] = await Promise.all([
            SimulationHistory.countDocuments(filter),
            SimulationHistory
                .find(filter)
                .sort({ updatedAt: -1 })
                .skip(skip)
                .limit(safePageSize)
                .select("_id draftName simulationName currentStep steps updatedAt createdAt")
        ]);

        // After tenant company repair, drafts may still be tagged with a prior companyId.
        if (total === 0 && companyID) {
            filter = userFilter;
            [total, drafts] = await Promise.all([
                SimulationHistory.countDocuments(filter),
                SimulationHistory
                    .find(filter)
                    .sort({ updatedAt: -1 })
                    .skip(skip)
                    .limit(safePageSize)
                    .select("_id draftName simulationName currentStep steps updatedAt createdAt")
            ]);
        }

        return res.status(200).json({
            status: true,
            page: safePage,
            pageSize: safePageSize,
            total,
            drafts
        });
    } catch (error) {
        console.error('Error fetching paged drafts:', error);
        return res.status(error.statusCode || 500).json({ status: false, message: error.message || 'Internal server error' });
    }
}

const getsimulationdraft = async (req, res) => {
    try {
        const scopedUserId = await resolveScopedUserId(req, req.body.userID);
        const { draftId, companyID } = req.body;
        if (!draftId || !scopedUserId || !companyID) {
            return res.status(400).json({ status: false, message: "draftId, userID and companyID are required" });
        }

        let draft = await SimulationHistory.findOne({ _id: draftId, userID: scopedUserId, companyID, isDraft: true }).lean();
        if (!draft) {
            draft = await SimulationHistory.findOne({ _id: draftId, userID: scopedUserId, isDraft: true }).lean();
        }
        if (!draft) {
            return res.status(404).json({ status: false, message: "Draft not found" });
        }

        const rehydrated = await rehydrateSimulationRecord(draft);
        return res.status(200).json({ status: true, draft: rehydrated });
    } catch (error) {
        return res.status(500).json({ status: false, message: error.message });
    }
}

const deletesimulationdraft = async (req, res) => {
    try {
        const scopedUserId = await resolveScopedUserId(req, req.body.userID);
        const { draftId, companyID } = req.body;
        if (!draftId || !scopedUserId || !companyID) {
            return res.status(400).json({ status: false, message: "draftId, userID and companyID are required" });
        }

        const existing = await SimulationHistory.findOne({ _id: draftId, userID: scopedUserId, companyID, isDraft: true }).select('payloadFileId');
        const result = await SimulationHistory.deleteOne({ _id: draftId, userID: scopedUserId, companyID, isDraft: true });
        if (result.deletedCount > 0 && existing?.payloadFileId) {
            await deletePayloadFromGridFS(existing.payloadFileId);
        }
        return res.status(200).json({ status: result.deletedCount > 0 });
    } catch (error) {
        return res.status(500).json({ status: false, message: error.message });
    }

}

const deletesimulation = async (req, res) => {
    try {
        const { simulationSMID, userID, force } = req.body;
        const companyID = req.auth?.companyId || req.body?.companyID || req.body?.companyId;
        if (!simulationSMID || !companyID) {
            return res.status(400).json({
                status: false,
                message: 'simulationSMID and companyID are required',
            });
        }

        const auth = await getAuthContext(req);
        if (auth?.userId && userID && auth.userId !== userID) {
            return res.status(403).json({
                status: false,
                message: 'userID does not match JWT subject',
            });
        }

        const wantForce = force === true || force === 'true' || force === 1 || force === '1';
        let forceRemoveIntelligenceSessions = false;
        if (wantForce) {
            const { isFullAdmin } = require('../subscription/services/platformAdminPermissions');
            if (!isFullAdmin(auth?.roles || req.auth?.roles || [])) {
                return res.status(403).json({
                    status: false,
                    message: 'Force delete (Intelligence Layer bypass) requires platform super/admin.',
                });
            }
            forceRemoveIntelligenceSessions = true;
        }

        const result = await deleteSimulation({
            simulationSMID,
            userID: auth?.userId || userID,
            companyID,
            forceRemoveIntelligenceSessions,
        });
        return res.status(200).json({ status: true, ...result });
    } catch (error) {
        if (error.code === 'NOT_FOUND') {
            return res.status(404).json({ status: false, message: error.message });
        }
        if (error.code === 'INDUSTRY_STARTER_SOURCE') {
            return res.status(409).json({
                status: false,
                blocked: true,
                reason: 'industry_starter_source',
                templateId: error.templateId || null,
                templateStatus: error.templateStatus || null,
                message: error.message,
            });
        }
        if (error.code === 'INTELLIGENCE_LAYER_LINKED') {
            return res.status(409).json({
                status: false,
                blocked: true,
                reason: 'intelligence_layer_linked',
                message: error.message,
            });
        }
        console.error('[deletesimulation] failed:', error);
        return res.status(500).json({ status: false, message: error.message });
    }
};

const getsimulations = async (req, res) => {
    try {
        const userID = await resolveScopedUserId(req, req.body.userID);
        const companyID = req.auth?.companyId || req.body?.companyID || req.body?.companyId || null;

        const historyFilter = buildSimulationHistoryFilter({ companyID, userID });
        if (!historyFilter) {
            return res.status(400).json({ status: false, message: 'userID or companyID is required' });
        }

        const current = await SimulationHistory.find(historyFilter).sort({ _id: -1 });
        const currentSmids = new Set(current.map((r) => r.simulationSMID).filter(Boolean));

        const legacyQuery = buildLegacyVcppsFilter({ companyID, userID });
        const legacyRaw = legacyQuery ? await Vcpps.find(legacyQuery) : [];
        const vcppsStatusMap = buildVcppsStatusMap(legacyRaw);

        const currentWithStatus = current.map((r) => {
            const obj = r.toObject();
            const liveStatus = vcppsStatusMap[r.simulationSMID];
            return { ...obj, status: liveStatus || obj.status, _isLegacy: false };
        });

        const { legacyPreview: legacy } = partitionLegacyVcpps(legacyRaw, currentSmids, Number.MAX_SAFE_INTEGER);

        res.status(200).json([...currentWithStatus, ...legacy]);
    } catch (error) {
        console.error('Error fetching simulation history:', error);
        res.status(error.statusCode || 500).json({error: error.message || 'Internal server error'});
    }
}

// Paged simulations list for Dashboard (server-side pagination).
// Returns current simulations page plus a small legacy preview (for the AAS browser UI).
const getsimulationsPaged = async (req, res) => {
    try {
        const userID = await resolveScopedUserId(req, req.body?.userID);
        // Prefer middleware-resolved company (handles stale localStorage / email rematch)
        const companyID = req.auth?.companyId || req.body?.companyID || req.body?.companyId || null;
        const { page = 1, pageSize = 10, includeLegacyPreview = true } = req.body || {};
        if (!userID && !companyID) {
            return res.status(400).json({ status: false, message: "userID or companyID is required" });
        }

        const historyFilter = buildSimulationHistoryFilter({ companyID, userID });
        if (!historyFilter) {
            return res.status(400).json({ status: false, message: 'userID or companyID is required' });
        }

        const safePage = Math.max(1, parseInt(page, 10) || 1);
        const safePageSize = Math.min(100, Math.max(1, parseInt(pageSize, 10) || 10));
        const skip = (safePage - 1) * safePageSize;

        const [totalCurrent, runningCurrent, completedCurrent, currentPage, currentSmidDocs] = await Promise.all([
            SimulationHistory.countDocuments(historyFilter),
            SimulationHistory.countDocuments({ ...historyFilter, status: 'running' }),
            SimulationHistory.countDocuments({ ...historyFilter, status: 'completed' }),
            SimulationHistory
                .find(historyFilter)
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(safePageSize),
            SimulationHistory.find(historyFilter).select('simulationSMID').lean(),
        ]);
        const currentSmids = new Set(currentSmidDocs.map((r) => r.simulationSMID).filter(Boolean));

        let legacyCount = 0;
        let legacyPreview = [];
        let legacyRaw = [];
        try {
            const legacyFilter = buildLegacyVcppsFilter({ companyID, userID });
            if (legacyFilter) {
                legacyRaw = await Vcpps.find(legacyFilter).sort({ _id: -1 });
            }
            const partitioned = partitionLegacyVcpps(
                legacyRaw,
                currentSmids,
                includeLegacyPreview ? 50 : 0,
            );
            legacyCount = partitioned.legacyCount;
            legacyPreview = partitioned.legacyPreview;
        } catch (legacyErr) {
            console.warn('[getsimulationsPaged] legacy Vcpps query failed:', legacyErr.message);
        }

        const legacyStatusMap = buildVcppsStatusMap(legacyRaw);

        const items = currentPage.map((r) => {
            const obj = typeof r.toObject === 'function' ? r.toObject() : r;
            const liveStatus = legacyStatusMap[r.simulationSMID];
            return { ...obj, status: liveStatus || obj.status, _isLegacy: false };
        });

        return res.status(200).json({
            status: true,
            page: safePage,
            pageSize: safePageSize,
            totalCurrent,
            legacyCount,
            items,
            legacyPreview,
            stats: {
                totalSimulations: totalCurrent + legacyCount,
                ongoingSimulations: runningCurrent,
                finishedSimulations: completedCurrent,
            }
        });
    } catch (error) {
        console.error('Error fetching paged simulation history:', error);
        return res.status(error.statusCode || 500).json({
            status: false,
            message: error.message || 'Internal server error',
        });
    }
}

// Restore metadata/simulationData/plcs that were offloaded to GridFS, so the
// response shape is identical whether or not the document was large.
async function rehydrateSimulationRecord(record) {
    if (!record || !record.payloadFileId) return record;
    try {
        const bundle = await loadPayloadFromGridFS(record.payloadFileId);
        return {
            ...record,
            metadata: bundle.metadata ?? record.metadata ?? null,
            simulationData: bundle.simulationData ?? record.simulationData ?? [],
            plcs: bundle.plcs ?? record.plcs ?? []
        };
    } catch (err) {
        console.error('[getsimulation] GridFS rehydrate failed:', record.payloadFileId, err.message);
        return record;
    }
}

const getsimulation = async (req, res) => {
    try {
        const smid = req.body.smid;
        const companyID = req.auth?.companyId || req.body.companyID || req.body.companyId;

        if (!companyID) {
            return res.status(400).json({ status: false, message: 'companyID is required' });
        }

        console.log(smid);

        const records = await SimulationHistory.find({
            simulationSMID: smid,
            companyID: String(companyID)
        }).lean();
        const rehydrated = await Promise.all(records.map(rehydrateSimulationRecord));

        res.status(200).json(rehydrated);
    } catch (error) {
        console.error('Error fetching simulation history:', error);
        res.status(500).json({error: 'Internal server error', message: error.message});
    }
}

const decodetoken = async (req, res) => {
    const {token} = req.body;
    const base64 = decodeURIComponent(token);

    console.log("URL DECODED " + base64);
// Step 2: Base64 decode
    const decoded = Buffer.from(base64, 'base64').toString('utf-8');

    console.log("DECODED " + decoded);
    const [subscriptionId] = decoded.split(",");

    console.log("SUBSCRIPTION ID" + subscriptionId);
    try {
        /* const response = await axios.get(

             `https://marketplaceapi.microsoft.com/api/saas/subscriptions/${subscriptionId}`,
             {
                 headers: {
                     Authorization: `Bearer ${base64}`,
                     "x-ms-marketplace-token": base64,
                     "Content-Type": "application/json"
                 }
             }
         );*/

        const resolveUrl = 'https://marketplaceapi.microsoft.com/api/saas/subscriptions/resolve?api-version=2018-08-31';

        const response = await axios.post(resolveUrl, null, {
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${base64}`, // during landing use token in Authorization
                'x-ms-marketplace-token': base64
            },
        });

        console.log(response.data);

        res.status(200).json(response.data);
    } catch (err) {
        console.error(err.response?.data || err.message);
        res.status(500).json({error: "Failed to retrieve subscription."});
    }
}

const getsimulationsbycompany = async (req, res) => {
    try {
        const companyID = req.auth?.companyId || req.body?.companyID || req.body?.companyId;
        if (!companyID) {
            return res.status(400).json({ status: false, message: 'companyID is required' });
        }

        // Current simulations from SimulationHistory
        const current = await SimulationHistory
            .find({ companyID: String(companyID), isDraft: { $ne: true } })
            .select('simulationName simulationDescription userID companyID simulationSMID createdAt')
            .sort({ createdAt: -1 });

        const legacyFilter = buildLegacyVcppsFilter({ companyID, userID: null });
        const legacyRaw = legacyFilter ? await Vcpps.find(legacyFilter) : [];
        const currentSmids = new Set(current.map((r) => r.simulationSMID).filter(Boolean));
        const { legacyPreview: legacy } = partitionLegacyVcpps(legacyRaw, currentSmids, Number.MAX_SAFE_INTEGER);

        res.status(200).json([...current, ...legacy]);
    } catch (error) {
        console.error('Error fetching company simulations:', error);
        res.status(500).json({ status: false, error: 'Internal server error', message: error.message });
    }
};


const uploaddocument = async (req, res) => {
    const FormData = require('form-data');
    const BASYX = 'https://basyx.tiemac.com';

    const {
        submodelId, idShort,
        contentType: clientContentType,
        docTitle, docVersion, effectiveDate,
        vendor, description, tags, uploadedBy
    } = req.body;
    const file = req.file;

    if (!submodelId || !idShort || !file) {
        return res.status(400).json({ status: false, message: 'submodelId, idShort, and file are required' });
    }

    // Use client-supplied content type override if provided, else use detected mimetype
    const resolvedContentType = (clientContentType && clientContentType.trim())
        ? clientContentType.trim()
        : (file.mimetype || 'application/octet-stream');

    // Base64-URL-encode the submodel ID
    const encodedSmId = Buffer.from(submodelId).toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const baseUrl = `${BASYX}/submodels/${encodedSmId}/submodel-elements`;

    try {
        async function ensureSubmodelExists() {
            try {
                await axios.get(`${BASYX}/submodels/${encodedSmId}`);
                return;
            } catch (err) {
                if (!(err && err.response && err.response.status === 404)) throw err;
            }
            const last = String(submodelId || '').split('/').pop() || '';
            const idx = last.indexOf('_');
            const idShortGuess = idx > 0 ? last.slice(0, idx) : (last || 'Submodel');
            const submodel = { id: submodelId, idShort: idShortGuess, modelType: 'Submodel', submodelElements: [] };
            await axios.put(`${BASYX}/submodels/${encodedSmId}`, submodel, {
                headers: { 'Content-Type': 'application/json' },
            });
        }

        // Step 1: upsert the File SubmodelElement
        const fileElement = {
            idShort,
            modelType: 'File',
            contentType: resolvedContentType,
            value: ''
        };
        try {
            await axios.put(`${baseUrl}/${idShort}`, fileElement, { headers: { 'Content-Type': 'application/json' } });
        } catch (putErr) {
            const errBody = putErr && putErr.response && putErr.response.data;
            const isElemNotFound = Array.isArray(errBody)
                ? errBody.some(e => e.correlationId === 'ElementDoesNotExistException-404')
                : (errBody && errBody.correlationId === 'ElementDoesNotExistException-404');
            const isSubmodelNotFound = putErr && putErr.response && putErr.response.status === 404;
            if (isSubmodelNotFound) {
                await ensureSubmodelExists();
                try {
                    await axios.put(`${baseUrl}/${idShort}`, fileElement, { headers: { 'Content-Type': 'application/json' } });
                    // success
                } catch (retryErr) {
                    const retryBody = retryErr && retryErr.response && retryErr.response.data;
                    const retryElemNotFound = Array.isArray(retryBody)
                        ? retryBody.some(e => e.correlationId === 'ElementDoesNotExistException-404')
                        : (retryBody && retryBody.correlationId === 'ElementDoesNotExistException-404');
                    if (retryElemNotFound) {
                        await axios.post(baseUrl, fileElement, { headers: { 'Content-Type': 'application/json' } });
                        // created element
                    } else {
                        throw retryErr;
                    }
                }
                return;
            }
            if (isElemNotFound) {
                await axios.post(baseUrl, fileElement, { headers: { 'Content-Type': 'application/json' } });
            } else {
                throw putErr;
            }
        }

        // Step 2: upload the binary attachment
        const formData = new FormData();
        formData.append('file', file.buffer, { filename: file.originalname, contentType: resolvedContentType });
        formData.append('fileName', file.originalname);
        await axios.put(`${baseUrl}/${idShort}/attachment`, formData, {
            headers: formData.getHeaders()
        });

        // Step 3: upsert a metadata SMC alongside the file element (idShort + '_Meta')
        // This stores all the document metadata as BaSyx Properties so the
        // Handover Documentation plugin and the Intelligence Layer can read them.
        const metaIdShort = `${idShort}_Meta`;
        const now = new Date().toISOString();
        const metaElement = {
            idShort: metaIdShort,
            modelType: 'SubmodelElementCollection',
            value: [
                { idShort: 'Title',         modelType: 'Property', valueType: 'xs:string', value: docTitle || '' },
                { idShort: 'OriginalFilename', modelType: 'Property', valueType: 'xs:string', value: file.originalname },
                { idShort: 'Version',       modelType: 'Property', valueType: 'xs:string', value: docVersion || '' },
                { idShort: 'EffectiveDate', modelType: 'Property', valueType: 'xs:string', value: effectiveDate || '' },
                { idShort: 'UploadedBy',    modelType: 'Property', valueType: 'xs:string', value: uploadedBy || '' },
                { idShort: 'UploadedAt',    modelType: 'Property', valueType: 'xs:dateTime', value: now },
                { idShort: 'Vendor',        modelType: 'Property', valueType: 'xs:string', value: vendor || '' },
                { idShort: 'Description',   modelType: 'Property', valueType: 'xs:string', value: description || '' },
                { idShort: 'Tags',          modelType: 'Property', valueType: 'xs:string', value: tags || '' },
                { idShort: 'ContentType',   modelType: 'Property', valueType: 'xs:string', value: resolvedContentType },
                { idShort: 'RelatedAsset',  modelType: 'Property', valueType: 'xs:string', value: submodelId },
                { idShort: 'ApprovedForAi', modelType: 'Property', valueType: 'xs:boolean', value: 'false' },
                { idShort: 'ApproverRole',  modelType: 'Property', valueType: 'xs:string', value: '' },
                { idShort: 'ApproverUserId', modelType: 'Property', valueType: 'xs:string', value: '' },
                { idShort: 'ApproverName',  modelType: 'Property', valueType: 'xs:string', value: '' },
                { idShort: 'ApprovedAt',    modelType: 'Property', valueType: 'xs:dateTime', value: '' },
            ]
        };

        // Try POST first, fall back to PUT on 409
        try {
            await axios.post(`${BASYX}/submodels/${encodedSmId}/submodel-elements`, metaElement, {
                headers: { 'Content-Type': 'application/json' }
            });
        } catch (metaErr) {
            if (metaErr?.response?.status === 409) {
                await axios.put(`${baseUrl}/${metaIdShort}`, metaElement, {
                    headers: { 'Content-Type': 'application/json' }
                });
            }
        }

        return res.status(200).json({ status: true, message: 'Document uploaded', approvedForAi: false });
    } catch (err) {
        console.error('uploaddocument error:', err?.response?.data || err.message);
        return res.status(500).json({ status: false, message: err?.response?.data?.message || err.message });
    }
};

function approvalMetaProperties(approved, approver) {
    return [
        { idShort: 'ApprovedForAi', modelType: 'Property', valueType: 'xs:boolean', value: approved ? 'true' : 'false' },
        { idShort: 'ApproverRole', modelType: 'Property', valueType: 'xs:string', value: approved ? 'Admin' : '' },
        { idShort: 'ApproverUserId', modelType: 'Property', valueType: 'xs:string', value: approved ? (approver.userId || '') : '' },
        { idShort: 'ApproverName', modelType: 'Property', valueType: 'xs:string', value: approved ? (approver.name || '') : '' },
        { idShort: 'ApprovedAt', modelType: 'Property', valueType: 'xs:dateTime', value: approved ? new Date().toISOString() : '' },
    ];
}

function mergeMetaProperties(existing, updates) {
    const list = Array.isArray(existing) ? existing.slice() : [];
    for (const prop of updates) {
        const idx = list.findIndex((child) => child && child.idShort === prop.idShort);
        if (idx >= 0) list[idx] = { ...list[idx], ...prop };
        else list.push(prop);
    }
    return list;
}

const approveAasDocumentForAi = async (req, res) => {
    const BASYX = 'https://basyx.tiemac.com';
    const { resolveTenantUserRole } = require('../subscription/enforcement/tenantRoleEnforcement');
    const { submodelId, idShort, approvedForAi, companyId } = req.body || {};

    if (!submodelId || !idShort || typeof approvedForAi !== 'boolean') {
        return res.status(400).json({
            status: false,
            message: 'submodelId, idShort, and approvedForAi (boolean) are required',
        });
    }
    if (!String(submodelId).startsWith('https://tiemaccorporation.com/ids/Submodel/')) {
        return res.status(400).json({ status: false, message: 'submodelId must be a Tiemac AAS document submodel' });
    }
    const safeIdShort = String(idShort).replace(/[^a-zA-Z0-9_]/g, '').trim();
    if (!safeIdShort || safeIdShort.endsWith('_Meta')) {
        return res.status(400).json({ status: false, message: 'idShort is invalid' });
    }

    try {
        const role = await resolveTenantUserRole(req.auth.email, companyId);
        if (role !== 'tenant_admin') {
            return res.status(403).json({
                status: false,
                message: 'Only a Tenant Admin can approve a document for AI use',
            });
        }

        const encodedSmId = Buffer.from(submodelId).toString('base64')
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const metaIdShort = `${safeIdShort}_Meta`;
        const metaUrl = `${BASYX}/submodels/${encodedSmId}/submodel-elements/${metaIdShort}`;

        let existing;
        try {
            const current = await axios.get(metaUrl);
            existing = current.data;
        } catch (err) {
            if (err?.response?.status === 404) {
                return res.status(404).json({ status: false, message: 'Document metadata not found' });
            }
            throw err;
        }

        const approverName = req.auth.decoded?.name
            || req.auth.decoded?.preferred_username
            || req.auth.email;
        const nextValue = mergeMetaProperties(
            existing && existing.value,
            approvalMetaProperties(approvedForAi, { userId: req.auth.userId, name: approverName })
        );
        const metaElement = {
            idShort: metaIdShort,
            modelType: 'SubmodelElementCollection',
            value: nextValue,
        };
        await axios.put(metaUrl, metaElement, { headers: { 'Content-Type': 'application/json' } });

        const approvedProp = nextValue.find((child) => child.idShort === 'ApprovedForAi');
        const roleProp = nextValue.find((child) => child.idShort === 'ApproverRole');
        const userProp = nextValue.find((child) => child.idShort === 'ApproverUserId');
        const nameProp = nextValue.find((child) => child.idShort === 'ApproverName');
        return res.status(200).json({
            status: true,
            approvedForAi: approvedProp?.value === 'true',
            approverRole: roleProp?.value || '',
            approverUserId: userProp?.value || '',
            approverName: nameProp?.value || '',
        });
    } catch (err) {
        console.error('approveAasDocumentForAi error:', err?.response?.data || err.message);
        return res.status(500).json({ status: false, message: err?.response?.data?.message || err.message });
    }
};

module.exports = {
    verifyuser,
    savesimulation,
    getsimulations,
    getsimulationsPaged,
    verifyusernew,
    saveuser,
    decodetoken,
    getsimulation,
    getsimulationsbycompany,
    savesimulationdraft,
    getsimulationdrafts,
    getsimulationdraftsPaged,
    getsimulationdraft,
    deletesimulationdraft,
    deletesimulation,
    uploaddocument,
    approveAasDocumentForAi
};
