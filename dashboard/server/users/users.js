const Companies = require('../models/Companies');
const Users = require('../models/Users');
const SimulationHistory = require('../models/SimulationHistory');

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

            const user = new Users({user_email: email, company_id: company._id});
            await user.save();

            return res.status(200).json({status: true, company: company});


        } else {
            const user = await Users.findOne({user_email: email});

            if (user) {
                return res.status(200).json({status: true, company: company});
            } else {
                const user = new Users({user_email: email, company_id: company._id});
                await user.save();
                return res.status(200).json({status: true, company: company});
            }
        }


    } catch (err) {
        res.status(500).json({status: false, message: err.message});
    }

}

const verifyusernew = async (req, res) => {
    const {email} = req.body;

    if (!email) return res.status(500).json({status: false, message: 'Email is required'});

    try {

        const user = await Users.findOne({user_email: email});

        if (user) {
            const company = await Companies.findOne({company_id:user.company_id});

            return res.status(200).json({status: true, company: company});
        } else {

            return res.status(200).json({status: false});
        }

    } catch (err) {
        res.status(500).json({status: false, message: err.message});
    }

}

const savesimulation = async (req, res) => {

    try {
        const saveSimulation = new SimulationHistory(req.body);
        await saveSimulation.save();
        res.status(200).json({status: true});
    } catch (error) {
        res.status(500).json({status: false, message: err.message});
    }

}

const getsimulations = async (req, res) => {
    try {
        const userID = req.body.userID;

        const records = await SimulationHistory.find({userID: userID});

        res.status(200).json(records);
    } catch (error) {
        console.error('Error fetching simulation history:', error);
        res.status(500).json({error: 'Internal server error'});
    }
}

module.exports = {verifyuser, savesimulation, getsimulations, verifyusernew};
