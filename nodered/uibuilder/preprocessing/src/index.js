const { createApp, ref, computed, onMounted } = Vue;

const ACCESS_TOKEN_SESSION_KEY = 'taaib_preprocessing_access_token';

function captureAccessTokenFromHash() {
    const raw = window.location.hash.replace(/^#/, '').trim();
    if (raw) {
        const params = new URLSearchParams(raw);
        const token = params.get('access_token');
        if (token) {
            // sessionStorage survives refresh in this tab, but not a new browser session.
            sessionStorage.setItem(ACCESS_TOKEN_SESSION_KEY, token);
            // Remove token from the address bar immediately.
            const cleanUrl = `${window.location.pathname}${window.location.search}`;
            history.replaceState(null, '', cleanUrl);
            return token;
        }
    }
    return sessionStorage.getItem(ACCESS_TOKEN_SESSION_KEY);
}

const app = createApp({
    setup() {
        const backgroundImage = ref('taaib_landing_page_image.png');
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const simulationSMID = ref('N/A');
        const processAreaSMID = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const vcppsList = ref([]);
        const searchQuery = ref('');
        const pastVcppsRetryTimer = ref(null);
        const initialFetchStarted = ref(false);
        const retryCount = ref(0);
        const MAX_RETRIES = 6;
        const deleteConfirmTarget = ref(null);
        const deleteError = ref('');
        const deletingSimulationSMID = ref('');
        const accessToken = ref(null);

        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        const filteredVcpps = computed(() => {
            const query = String(searchQuery.value || '').trim().toLowerCase();
            if (!query) return vcppsList.value;
            return vcppsList.value.filter(vcpps => {
                const name = String(vcpps.userFriendlyName || '').toLowerCase();
                const id = String(vcpps.vcppsId || '').toLowerCase();
                return name.includes(query) || id.includes(query);
            });
        });

        const basePayload = () => ({
            userId: userId.value,
            companyId: companyId.value,
            simulationSMID: simulationSMID.value,
            processAreaSMID: processAreaSMID.value
        });

        const requestPastVcpps = () => {
            uibuilder.send({
                topic: 'get-past-vcpps',
                payload: basePayload()
            });
        };

        const requestInitialData = () => {
            if (initialFetchStarted.value) return;
            initialFetchStarted.value = true;
            retryCount.value = 0;

            uibuilder.send({
                topic: 'get-logo',
                payload: basePayload()
            });
            requestPastVcpps();

            const scheduleRetry = () => {
                if (pastVcppsRetryTimer.value) clearTimeout(pastVcppsRetryTimer.value);
                if (retryCount.value >= MAX_RETRIES) return;
                const delayMs = Math.min(1000 * Math.pow(2, retryCount.value), 8000);
                pastVcppsRetryTimer.value = setTimeout(() => {
                    if (Array.isArray(vcppsList.value) && vcppsList.value.length > 0) return;
                    retryCount.value += 1;
                    requestPastVcpps();
                    scheduleRetry();
                }, delayMs);
            };

            scheduleRetry();
        };

        onMounted(() => {
            accessToken.value = captureAccessTokenFromHash();

            setInterval(() => {
                sessionTime.value++;
            }, 1000);

            const urlParams = new URLSearchParams(window.location.search);
            userId.value = urlParams.get('userId') || urlParams.get('userid') || 'N/A';
            companyId.value = urlParams.get('companyId') || urlParams.get('companyid') || 'N/A';
            simulationSMID.value = urlParams.get('simulationSMID') || urlParams.get('simulationsmid') || 'N/A';
            processAreaSMID.value =
                urlParams.get('processAreaSMID') ||
                urlParams.get('processareasmid') ||
                'N/A';

            try { uibuilder.start(); } catch (e) { console.warn('uibuilder.start failed or already started', e); }
            uibuilder.onChange('ioConnected', (connected) => {
                if (connected) requestInitialData();
            });
            setTimeout(() => requestInitialData(), 1200);
        });

        uibuilder.onChange('msg', (msg) => {
            if (msg.topic === 'simulation-deleted') {
                deleteConfirmTarget.value = null;
                deleteError.value = '';
                deletingSimulationSMID.value = '';
                requestPastVcpps();
            } else if (msg.topic === 'simulation-delete-error') {
                deleteError.value = msg.payload?.message || 'Delete failed.';
                deletingSimulationSMID.value = '';
            } else if (msg.topic === 'logo-data') {
                logo.value = msg.payload.logo;
            } else if (msg.topic === 'past-vcpps') {
                const incoming = Array.isArray(msg.payload) ? msg.payload : [];
                vcppsList.value = incoming.map((vcpps, index) => ({
                    vcppsId: vcpps?.vcppsId || `unknown-${index}`,
                    userFriendlyName: (vcpps?.userFriendlyName && String(vcpps.userFriendlyName).trim()) || 'Unnamed vCPPS',
                    createdAt: vcpps?.createdAt || 'N/A',
                    status: vcpps?.status || 'unknown',
                    aiControl: vcpps?.aiControl != null && vcpps.aiControl !== '' ? vcpps.aiControl : 'no',
                    simulationSMID: vcpps?.simulationSMID || null,
                    companyId: vcpps?.companyId || vcpps?.companyID || null,
                }));
                if (pastVcppsRetryTimer.value) {
                    clearTimeout(pastVcppsRetryTimer.value);
                    pastVcppsRetryTimer.value = null;
                }
            } else if (msg.topic === 'redirect-plc-logic') {
                window.location.href = msg.payload.url;
            } else if (msg.topic === 'vcpps-created' || msg.topic === 'vcpps-deleted') {
                requestPastVcpps();
            }
        });

        const uploadLogo = (event) => {
            const file = event.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (e) => {
                uibuilder.send({
                    topic: 'upload-logo',
                    payload: { ...basePayload(), logo: e.target.result }
                });
            };
            reader.readAsDataURL(file);
        };

        const triggerLogoUpload = () => {
            document.getElementById('logo-upload').click();
        };

        const loadVcpps = (vcppsId) => {
            uibuilder.send({
                topic: 'load-vcpps',
                payload: { ...basePayload(), vcppsId }
            });
        };

        const hasDashboard = (vcpps) => {
            if (!vcpps || typeof vcpps.vcppsId !== 'string') return false;
            const hasId = vcpps.vcppsId.trim() !== '' && vcpps.vcppsId !== 'N/A';
            const status = String(vcpps.status || '').trim().toLowerCase();
            const dashboardStatuses = new Set(['running', 'stopped', 'completed']);
            return hasId && dashboardStatuses.has(status);
        };

        const openDashboard = (vcpps) => {
            if (!hasDashboard(vcpps)) return;
            const simSmid = vcpps.simulationSMID || simulationSMID.value || 'N/A';
            const params = new URLSearchParams({
                userId: userId.value || 'N/A',
                companyId: companyId.value || 'N/A',
                simulationSMID: simSmid,
                vcppsId: vcpps.vcppsId
            });
            if (processAreaSMID.value && processAreaSMID.value !== 'N/A') {
                params.set('processAreaSMID', processAreaSMID.value);
            }
            window.location.href = `../dashboard/?${params.toString()}`;
        };

        const openDeleteConfirm = (vcpps) => {
            const simSmid = vcpps?.simulationSMID || simulationSMID.value;
            const rowCompanyId = vcpps?.companyId || companyId.value;
            if (!simSmid || simSmid === 'N/A') {
                alert('Missing simulationSMID on this vCPPS row. Update Node-RED "Format Past vCPPS" node.');
                return;
            }
            if (!rowCompanyId || rowCompanyId === 'N/A') {
                alert('Missing company context for delete.');
                return;
            }
            deleteError.value = '';
            deleteConfirmTarget.value = {
                name: vcpps?.userFriendlyName || simSmid,
                simulationSMID: simSmid,
                companyId: rowCompanyId,
                vcppsId: vcpps?.vcppsId,
            };
        };

        const closeDeleteConfirm = () => {
            if (deletingSimulationSMID.value) return;
            deleteConfirmTarget.value = null;
            deleteError.value = '';
        };

        const confirmDeleteSimulation = () => {
            if (!deleteConfirmTarget.value) return;
            const simSmid = deleteConfirmTarget.value.simulationSMID;
            const rowCompanyId = deleteConfirmTarget.value.companyId || companyId.value;
            if (!rowCompanyId || rowCompanyId === 'N/A') {
                deleteError.value = 'Missing company context.';
                return;
            }
            if (!accessToken.value) {
                deleteError.value = 'Delete is only available when opened from Simulation Dashboard (vCPPS button).';
                return;
            }

            deletingSimulationSMID.value = simSmid;
            deleteError.value = '';
            // Keep the browser on same-origin uibuilder/WebSocket traffic. Node-RED
            // forwards this JWT as Authorization to dashboard/server.
            uibuilder.send({
                topic: 'delete-simulation',
                payload: {
                    userId: userId.value,
                    companyId: rowCompanyId,
                    simulationSMID: simSmid,
                    simulationName: deleteConfirmTarget.value.name,
                    vcppsId: deleteConfirmTarget.value.vcppsId,
                    accessToken: accessToken.value,
                }
            });
        };

        const createNewVcpps = () => {
            const userFriendlyName = prompt('Enter a user-friendly name for this vCPPS (max 50 characters):', '');
            if (!userFriendlyName || userFriendlyName.length > 50) {
                alert('User-friendly name must be 50 characters or less and cannot be empty.');
                return;
            }
            uibuilder.send({
                topic: 'create-vcpps',
                payload: {
                    ...basePayload(),
                    userFriendlyName
                }
            });
        };

        return {
            backgroundImage,
            userId,
            companyId,
            simulationSMID,
            processAreaSMID,
            sessionTime,
            formattedSessionTime,
            logo,
            vcppsList,
            searchQuery,
            filteredVcpps,
            uploadLogo,
            triggerLogoUpload,
            loadVcpps,
            hasDashboard,
            openDashboard,
            createNewVcpps,
            openDeleteConfirm,
            closeDeleteConfirm,
            confirmDeleteSimulation,
            deleteConfirmTarget,
            deleteError,
            deletingSimulationSMID,
        };
    }
});

app.mount('#app');
