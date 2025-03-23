const Companies = require('../models/Companies');

export const verifyuser = async (req, res) => {
    const {company_name} = req.body;

    if (!company_name) return res.status(400).json({message: 'Company name is required'});


    try {
        const company = await Companies.findOne({company_name});

        if (!company) {
            return res.status(404).json({message: 'Company not found'});
        }

        res.json({message: 'Company exists', company});
    } catch (err) {
        res.status(500).json({message: 'Server error', error: err.message});
    }

}
