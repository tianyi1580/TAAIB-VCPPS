/**
 * Lightweight company binding for simulation READ APIs.
 * Avoids subscription entitlement/billing middleware (CastError / decrypt failures → 500).
 * Caller must already pass requireAuth.
 */
async function attachCompanyForSimRead(req, res, next) {
  try {
    if (!req.auth?.email) {
      return res.status(401).json({ status: false, message: 'Authentication required' });
    }

    const Users = require('../models/Users');
    const emailLc = String(req.auth.email).toLowerCase();
    const bodyCompany = req.body?.companyID || req.body?.companyId || req.query?.companyId || null;

    let companyId = null;
    try {
      const mongoUser = await Users.findOne({
        $or: [{ user_email: emailLc }, { user_email: req.auth.email }],
      }).lean();
      if (mongoUser?.company_id) {
        companyId = String(mongoUser.company_id);
      }
    } catch (err) {
      console.warn('[simReadAccess] Users lookup failed:', err.message);
    }

    // Fall back to body/localStorage company when Users row is missing
    if (!companyId && bodyCompany) {
      companyId = String(bodyCompany);
    }

    if (!companyId) {
      return res.status(400).json({
        status: false,
        message: 'companyID could not be resolved for this user',
        reason: 'missing_company_id',
      });
    }

    req.auth.companyId = companyId;
    if (req.body && typeof req.body === 'object') {
      req.body.companyID = companyId;
      req.body.companyId = companyId;
    }
    return next();
  } catch (err) {
    console.error('[simReadAccess]', err);
    return res.status(500).json({
      status: false,
      message: err.message || 'Failed to resolve company for simulation read',
    });
  }
}

module.exports = { attachCompanyForSimRead };
