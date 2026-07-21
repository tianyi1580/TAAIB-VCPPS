/**
 * Simulation delete authorization.
 * Default ON: require tenant/platform admin (ENFORCE_SIMULATION_DELETE_ADMIN=false to disable).
 */
const ENFORCE_TENANT_ADMIN_DELETE = String(
    process.env.ENFORCE_SIMULATION_DELETE_ADMIN || 'true',
).toLowerCase() === 'true';

async function simulationDeleteAuth(req, res, next) {
    if (!ENFORCE_TENANT_ADMIN_DELETE) {
        return next();
    }
    const { requireSimulationDeleteRole } = require('../subscription/middleware/subscriptionAuth');
    return requireSimulationDeleteRole(req, res, next);
}

module.exports = { simulationDeleteAuth, ENFORCE_TENANT_ADMIN_DELETE };
