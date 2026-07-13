/**
 * Simulation delete authorization — prepared for Tenant Admin enforcement.
 *
 * Set ENFORCE_SIMULATION_DELETE_ADMIN=true to require tenant/platform admin
 * (requireTenantAdmin from subscription middleware).
 */
// const { requireTenantAdmin } = require('../subscription/middleware/subscriptionAuth');

const ENFORCE_TENANT_ADMIN_DELETE = String(
    process.env.ENFORCE_SIMULATION_DELETE_ADMIN || 'false',
).toLowerCase() === 'true';

async function simulationDeleteAuth(req, res, next) {
    if (!ENFORCE_TENANT_ADMIN_DELETE) {
        return next();
    }
    const { requireTenantAdmin } = require('../subscription/middleware/subscriptionAuth');
    return requireTenantAdmin(req, res, next);
}

module.exports = { simulationDeleteAuth, ENFORCE_TENANT_ADMIN_DELETE };
