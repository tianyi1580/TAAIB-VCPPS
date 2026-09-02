const axios = require('axios');
const { BASYX_BASE_URL, toUrlSafeB64 } = require('./basyxDelete');

async function getResource(collectionPath, encodedId) {
  if (!encodedId) return { ok: false, skipped: true, data: null };
  const url = `${BASYX_BASE_URL}${collectionPath}/${encodedId}`;
  try {
    const res = await axios.get(url, { validateStatus: () => true, timeout: 30000 });
    if (res.status === 200 && res.data) {
      return { ok: true, status: res.status, data: res.data };
    }
    if (res.status === 404) {
      return { ok: false, status: 404, data: null };
    }
    return { ok: false, status: res.status, data: null, message: res.data };
  } catch (err) {
    return { ok: false, message: err.message, data: null };
  }
}

async function getShell(encodedOrPlainId) {
  return getResource('/shells', toUrlSafeB64(encodedOrPlainId));
}

async function getSubmodel(encodedOrPlainId) {
  return getResource('/submodels', toUrlSafeB64(encodedOrPlainId));
}

module.exports = {
  BASYX_BASE_URL,
  toUrlSafeB64,
  getShell,
  getSubmodel,
};
