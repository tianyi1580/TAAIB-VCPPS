const axios = require('axios');

const BASYX_BASE_URL = (process.env.BASYX_BASE_URL || 'https://basyx.tiemac.com').replace(/\/$/, '');

function toUrlSafeB64(id) {
    const raw = String(id || '');
    if (!raw.includes('tiemaccorporation.com')) {
        return raw;
    }
    return Buffer.from(raw, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

async function deleteResource(collectionPath, encodedId) {
    if (!encodedId) return { ok: false, skipped: true };
    const url = `${BASYX_BASE_URL}${collectionPath}/${encodedId}`;
    try {
        const res = await axios.delete(url, { validateStatus: () => true, timeout: 120000 });
        if (res.status === 204 || res.status === 200 || res.status === 404) {
            return { ok: true, status: res.status };
        }
        return { ok: false, status: res.status, message: res.data };
    } catch (err) {
        return { ok: false, message: err.message };
    }
}

async function deleteSubmodel(encodedOrPlainId) {
    return deleteResource('/submodels', toUrlSafeB64(encodedOrPlainId));
}

async function deleteShell(encodedOrPlainId) {
    return deleteResource('/shells', toUrlSafeB64(encodedOrPlainId));
}

module.exports = {
    BASYX_BASE_URL,
    toUrlSafeB64,
    deleteSubmodel,
    deleteShell,
};
