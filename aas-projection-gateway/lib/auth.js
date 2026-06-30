const crypto = require('crypto');
const ApiKey = require('../models/ApiKey');

function hashApiKey(plainKey) {
    return crypto.createHash('sha256').update(String(plainKey)).digest('hex');
}

/**
 * On startup: store hash of GATEWAY_API_KEY in Mongo (never the plain key).
 * Allows rotating keys later by adding rows to aas_gateway_api_keys.
 */
async function ensureDefaultApiKeyFromEnv() {
    const plain = process.env.API_KEY || process.env.GATEWAY_API_KEY;
    if (!plain) {
        console.warn('[aas-gateway] API_KEY not set — all protected routes will return 500');
        return;
    }

    const keyHash = hashApiKey(plain);
    await ApiKey.findOneAndUpdate(
        { label: 'env-default' },
        {
            $set: {
                keyHash,
                label: 'env-default',
                active: true,
                scopes: ['gateway:read', 'gateway:write'],
            },
            $setOnInsert: { createdAt: new Date() },
        },
        { upsert: true, new: true },
    );
    console.log('[aas-gateway] API key hash registered in aas_gateway_api_keys (env-default)');
}

async function isValidApiKey(plainKey) {
    if (!plainKey) return false;

    const envKey = process.env.API_KEY || process.env.GATEWAY_API_KEY;
    if (envKey && plainKey === envKey) {
        return true;
    }

    const keyHash = hashApiKey(plainKey);
    const doc = await ApiKey.findOne({ keyHash, active: true }).lean();
    if (doc) {
        ApiKey.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() } }).catch(() => {});
        return true;
    }
    return false;
}

function requireApiKey(publicPaths = []) {
    return async (req, res, next) => {
        if (publicPaths.some((p) => req.path === p || req.path.startsWith(p))) {
            return next();
        }

        const envKey = process.env.API_KEY || process.env.GATEWAY_API_KEY;
        if (!envKey) {
            return res.status(500).json({ error: 'API_KEY not configured on gateway' });
        }

        const headerKey = req.headers['x-api-key'];
        if (!headerKey) {
            return res.status(401).json({ error: 'Unauthorized: missing X-API-Key header' });
        }

        try {
            const ok = await isValidApiKey(headerKey);
            if (!ok) {
                return res.status(401).json({ error: 'Unauthorized: invalid X-API-Key' });
            }
            return next();
        } catch (err) {
            console.error('[aas-gateway] auth check failed:', err);
            return res.status(500).json({ error: 'Auth check failed' });
        }
    };
}

module.exports = {
    hashApiKey,
    ensureDefaultApiKeyFromEnv,
    requireApiKey,
};
