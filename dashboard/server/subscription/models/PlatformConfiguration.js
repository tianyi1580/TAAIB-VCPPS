const mongoose = require('mongoose');
const { CONFIG_TYPES } = require('../config');

const platformConfigurationSchema = new mongoose.Schema(
  {
    configKey: { type: String, required: true, unique: true, index: true },
    encryptedValue: {
      ciphertext: { type: String },
      iv: { type: String },
      tag: { type: String },
    },
    configType: {
      type: String,
      enum: Object.values(CONFIG_TYPES),
      default: CONFIG_TYPES.GENERAL,
    },
    isSensitive: { type: Boolean, default: true },
    description: { type: String },
    updatedBy: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PlatformConfiguration', platformConfigurationSchema, 'platform_configurations');
