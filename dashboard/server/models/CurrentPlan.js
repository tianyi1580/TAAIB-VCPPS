// models/Company.js
const mongoose = require('mongoose');

const planSchema = new mongoose.Schema({
    plan_name: {type: String, required: true, unique: true},

});

module.exports = mongoose.model('CurrentPlan', planSchema);
