/**
 * Phase F — embed allowlist for public starter pages / PDF preview iframes.
 * Michael: https://tiemaccorporation.com/industry-starters (origin = https://tiemaccorporation.com)
 */
function parseEmbedOrigins() {
  const raw = String(process.env.STARTER_PUBLIC_EMBED_ORIGINS || 'https://tiemaccorporation.com').trim();
  const parts = raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  const origins = new Set(["'self'"]);
  for (const part of parts) {
    try {
      const url = new URL(part.includes('://') ? part : `https://${part}`);
      origins.add(`${url.protocol}//${url.host}`);
    } catch (_err) {
      // skip invalid
    }
  }
  return Array.from(origins);
}

function frameAncestorsCsp() {
  return `frame-ancestors ${parseEmbedOrigins().join(' ')}`;
}

function applyPublicEmbedHeaders(res) {
  res.setHeader('Content-Security-Policy', frameAncestorsCsp());
  // Do not set X-Frame-Options DENY — CSP frame-ancestors is the allowlist.
  res.removeHeader('X-Frame-Options');
}

function getPublicEmbedPolicy() {
  return {
    allowedOrigins: parseEmbedOrigins().filter((o) => o !== "'self'"),
    frameAncestors: frameAncestorsCsp(),
    marketingPath: 'https://tiemaccorporation.com/industry-starters',
  };
}

module.exports = {
  parseEmbedOrigins,
  frameAncestorsCsp,
  applyPublicEmbedHeaders,
  getPublicEmbedPolicy,
};
