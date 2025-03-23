// models/Company.js
const mongoose = require('mongoose');

const companySchema = new mongoose.Schema({
    company_name: { type: String, required: true, unique: true },
});

module.exports = mongoose.model('Companies', companySchema);
