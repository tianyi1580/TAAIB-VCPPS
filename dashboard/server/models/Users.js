// models/Company.js
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    user_email: {type: String, required: true, unique: true},
    company_id: {type: String, required: true},
    user_username: {type: String, required: false},
    user_id: {type: String, required: false},
    user_name: {type: String, required: false},
    user_address1: {type: String, required: false},
    user_address2: {type: String, required: false},
    user_country: {type: String, required: false},
    user_state: {type: String, required: false},
    user_city: {type: String, required: false},
    user_zipcode: {type: String, required: false},
    user_phone: {type: String, required: false},
    user_website: {type: String, required: false},
    user_plan: {type: String, required: false},
    user_notes: {type: String, required: false},
});

module.exports = mongoose.model('Users', userSchema);
