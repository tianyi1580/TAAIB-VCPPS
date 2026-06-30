/**
 * BaSyx HTTP upsert client (ported from CreateSimulation.vue).
 * POST to create; 409 or existing-on-500 → PUT to update.
 */

const BASYX_BASE_URL = (process.env.BASYX_BASE_URL || 'https://basyx.tiemac.com').replace(/\/$/, '');
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status) {
    return status === 429 || status === 502 || status === 503 || status === 504
        || (status >= 500 && status <= 599);
}

function computeBackoffMs(attempt) {
    const base = 400;
    const max = 6000;
    const jitter = 0.85 + Math.random() * 0.3;
    return Math.min(max, Math.round(base * Math.pow(2, attempt - 1) * jitter));
}

async function readBodySafe(res) {
    try {
        return await res.text();
    } catch {
        return '';
    }
}

function toUrlSafeB64(id) {
    return Buffer.from(String(id), 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

async function fetchWithRetry(url, init, opts = { maxAttempts: 2 }) {
    let lastErr = null;
    for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
        try {
            const res = await fetch(url, init);
            if (res.ok) return res;
            if (attempt < opts.maxAttempts && isTransientStatus(res.status)) {
                await sleep(computeBackoffMs(attempt));
                continue;
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (attempt < opts.maxAttempts) {
                await sleep(computeBackoffMs(attempt));
                continue;
            }
        }
    }
    throw lastErr || new Error('fetchWithRetry failed');
}

async function upsertResource({
    collectionPath,
    item,
    idShort,
    label,
}) {
    const id = item?.id;
    if (!id) {
        throw new Error(`${label} missing id (${idShort || 'unknown'})`);
    }

    const postRes = await fetchWithRetry(`${BASYX_BASE_URL}${collectionPath}`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(item),
    }, { maxAttempts: 2 });

    if (postRes.ok || postRes.status === 201) return;

    const encodedId = toUrlSafeB64(id);
    const itemUrl = `${BASYX_BASE_URL}${collectionPath}/${encodedId}`;

    if (postRes.status === 409) {
        const putRes = await fetchWithRetry(itemUrl, {
            method: 'PUT',
            headers: JSON_HEADERS,
            body: JSON.stringify(item),
        }, { maxAttempts: 4 });
        if (!putRes.ok) {
            const body = await readBodySafe(putRes);
            throw new Error(`BaSyx ${label} PUT failed for ${idShort}: HTTP ${putRes.status} ${body}`);
        }
        return;
    }

    if (postRes.status === 500) {
        const getRes = await fetchWithRetry(itemUrl, { method: 'GET' }, { maxAttempts: 2 });
        if (getRes.ok) {
            const putRes = await fetchWithRetry(itemUrl, {
                method: 'PUT',
                headers: JSON_HEADERS,
                body: JSON.stringify(item),
            }, { maxAttempts: 4 });
            if (!putRes.ok) {
                const body = await readBodySafe(putRes);
                throw new Error(`BaSyx ${label} PUT failed for ${idShort}: HTTP ${putRes.status} ${body}`);
            }
            return;
        }
        const body = await readBodySafe(postRes);
        throw new Error(
            `BaSyx ${label} POST failed for ${idShort}: HTTP ${postRes.status} ${body}`
        );
    }

    const body = await readBodySafe(postRes);
    throw new Error(`BaSyx ${label} POST failed for ${idShort}: HTTP ${postRes.status} ${body}`);
}

async function upsertShell(shell) {
    await upsertResource({
        collectionPath: '/shells',
        item: shell,
        idShort: shell?.idShort || 'Shell',
        label: 'shell',
    });
}

async function upsertSubmodel(sm) {
    await upsertResource({
        collectionPath: '/submodels',
        item: sm,
        idShort: sm?.idShort || 'Submodel',
        label: 'submodel',
    });
}

/**
 * Merge a single top-level submodel element into an existing submodel.
 * Used for per-process-area chunks so that projecting P1 does not wipe P2
 * (a full submodel PUT would replace all elements with just one PA).
 */
async function upsertSubmodelElement(submodelId, element) {
    if (!submodelId) {
        throw new Error('upsertSubmodelElement missing submodel id');
    }
    const idShort = element?.idShort;
    if (!idShort) {
        throw new Error(`upsertSubmodelElement missing element idShort (submodel ${submodelId})`);
    }

    const encodedSmId = toUrlSafeB64(submodelId);
    const collectionUrl = `${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements`;
    const elementUrl = `${collectionUrl}/${encodeURIComponent(idShort)}`;

    const postRes = await fetchWithRetry(collectionUrl, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(element),
    }, { maxAttempts: 2 });

    if (postRes.ok || postRes.status === 201) return;

    if (postRes.status === 409) {
        const putRes = await fetchWithRetry(elementUrl, {
            method: 'PUT',
            headers: JSON_HEADERS,
            body: JSON.stringify(element),
        }, { maxAttempts: 4 });
        if (!putRes.ok) {
            const body = await readBodySafe(putRes);
            throw new Error(`BaSyx submodel-element PUT failed for ${idShort}: HTTP ${putRes.status} ${body}`);
        }
        return;
    }

    if (postRes.status === 500) {
        const getRes = await fetchWithRetry(elementUrl, { method: 'GET' }, { maxAttempts: 2 });
        if (getRes.ok) {
            const putRes = await fetchWithRetry(elementUrl, {
                method: 'PUT',
                headers: JSON_HEADERS,
                body: JSON.stringify(element),
            }, { maxAttempts: 4 });
            if (!putRes.ok) {
                const body = await readBodySafe(putRes);
                throw new Error(`BaSyx submodel-element PUT failed for ${idShort}: HTTP ${putRes.status} ${body}`);
            }
            return;
        }
        const body = await readBodySafe(postRes);
        throw new Error(`BaSyx submodel-element POST failed for ${idShort}: HTTP ${postRes.status} ${body}`);
    }

    const body = await readBodySafe(postRes);
    throw new Error(`BaSyx submodel-element POST failed for ${idShort}: HTTP ${postRes.status} ${body}`);
}

async function upsertConceptDescription(cd) {
    await upsertResource({
        collectionPath: '/concept-descriptions',
        item: cd,
        idShort: cd?.idShort || cd?.id || 'ConceptDescription',
        label: 'concept-description',
    });
}

async function upsertConceptDescriptions(conceptDescriptions) {
    if (!Array.isArray(conceptDescriptions) || !conceptDescriptions.length) return;
    for (const cd of conceptDescriptions) {
        await upsertConceptDescription(cd);
    }
}

module.exports = {
    BASYX_BASE_URL,
    upsertShell,
    upsertSubmodel,
    upsertSubmodelElement,
    upsertConceptDescription,
    upsertConceptDescriptions,
    toUrlSafeB64,
};
