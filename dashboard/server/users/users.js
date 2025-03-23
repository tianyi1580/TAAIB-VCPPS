const Companies = require('../models/Companies');
const Users = require('../models/Users');

const verifyuser = async (req, res) => {

    const getBaseDomain = (email) => {
        if (!email.includes('@')) return null;

        const domainPart = email.split('@')[1]; // e.g., "example.co.in"
        const domainName = domainPart.split('.')[0]; // e.g., "example"

        return domainName;
    };

    const {email} = req.body;

    if (!email) return res.status(500).json({status: false, message: 'Email is required'});

    const company_name = getBaseDomain(email);

    try {


        const company = await Companies.findOne({company_name});

        if (!company) {

            const company = new Companies({company_name});
            await company.save();

            const user = new Users({user_email:email,company_id:company._id});
            await user.save();

            return res.status(200).json({status: true, message: 'Company not found'});

            return res.status(200).json({status: true, message: 'Company not found'});
        } else {
            const user = await Users.findOne({user_email: email});

            if (user) {
                return res.status(200).json({status: true, message: 'Company not found'});
            } else {
                const user = new Users({user_email:email,company_id:company._id});
                await user.save();
                return res.status(200).json({status: true, message: 'Company not found'});
            }
        }


    } catch (err) {
        res.status(500).json({status: false, message: err.message});
    }

}
module.exports = {verifyuser};
