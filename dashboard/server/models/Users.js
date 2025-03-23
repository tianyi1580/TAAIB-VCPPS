// models/Company.js
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    user_email: {type: String, required: true, unique: true},
    company_id: {type: String, required: true},

});

module.exports = mongoose.model('Users', userSchema);
