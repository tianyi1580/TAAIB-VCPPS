const PlatformConfiguration = require('../models/PlatformConfiguration');
const { encrypt, decrypt, maskSecret } = require('../crypto/encryption');
const { CONFIG_TYPES } = require('../config');

async function getConfig(configKey) {
  const record = await PlatformConfiguration.findOne({ configKey });
  if (!record) return null;
  if (!record.encryptedValue || !record.encryptedValue.ciphertext) return null;
  try {
    return decrypt(record.encryptedValue);
  } catch (err) {
    console.warn('[configService] decrypt failed for', configKey, err.message);
    return null;
  }
}

async function getConfigRaw(configKey) {
  return PlatformConfiguration.findOne({ configKey });
}

async function setConfig(configKey, value, { adminEmail, configType = CONFIG_TYPES.GENERAL, description, isSensitive = true } = {}) {
  const encrypted = encrypt(String(value));
  return PlatformConfiguration.findOneAndUpdate(
    { configKey },
    {
      configKey,
      encryptedValue: encrypted,
      configType,
      isSensitive,
      description,
      updatedBy: adminEmail,
    },
    { upsert: true, new: true }
  );
}

async function getConfigMasked(configKey) {
  const record = await PlatformConfiguration.findOne({ configKey });
  if (!record || !record.encryptedValue?.ciphertext) return null;
  try {
    const value = decrypt(record.encryptedValue);
    return {
      configKey,
      maskedValue: record.isSensitive ? maskSecret(value) : value,
      configType: record.configType,
      updatedBy: record.updatedBy,
      updatedAt: record.updatedAt,
      isSet: true,
    };
  } catch {
    return { configKey, isSet: false, error: 'Decryption failed' };
  }
}

async function getConfigGroupMasked(configType) {
  const records = await PlatformConfiguration.find({ configType });
  return Promise.all(records.map((r) => getConfigMasked(r.configKey)));
}

async function deleteConfig(configKey, adminEmail) {
  return PlatformConfiguration.findOneAndDelete({ configKey });
}

module.exports = {
  getConfig,
  getConfigRaw,
  setConfig,
  getConfigMasked,
  getConfigGroupMasked,
  deleteConfig,
};
