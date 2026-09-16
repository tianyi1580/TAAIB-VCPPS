const mongoose = require('mongoose');

const landingHomeBundleSchema = new mongoose.Schema(
  {
    bundleKey: { type: String, required: true, unique: true, default: 'home', index: true },
    revision: { type: Number, required: true, default: 1 },
    publishedAt: { type: Date, required: true },
    draft: { type: mongoose.Schema.Types.Mixed, required: true },
    published: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model(
  'LandingHomeBundle',
  landingHomeBundleSchema,
  'landing_home_bundles',
);
