const Companies = require('../models/Companies');

const verifyuser = async (req, res) => {

    const getBaseDomain = (email) => {
        if (!email.includes('@')) return null;

        const domainPart = email.split('@')[1]; // e.g., "example.co.in"
        const domainName = domainPart.split('.')[0]; // e.g., "example"

        return domainName;
    };

    const {email} = req.body;

    if (!email) return res.status(200).json({status: false, message: 'Email is required'});

    const company_name = getBaseDomain(email);

    try {


        const company = await Companies.findOne({company_name});

        if (!company) {

            return res.status(200).json({status: false, message: 'Company not found'});
        }

        res.json({status: true, company});
    } catch (err) {
        res.status(200).json({status: false, message: err.message});
    }

}
module.exports = { verifyuser };
