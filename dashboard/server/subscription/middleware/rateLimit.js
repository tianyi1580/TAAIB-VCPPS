const registrationAttempts = new Map();
// Short window for testing; restore to 15 * 60 * 1000 for production.
const WINDOW_MS = 10 * 1000;
const MAX_ATTEMPTS = 5;

function getIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
}

function registrationRateLimit(req, res, next) {
  const ip = getIp(req);
  const now = Date.now();
  const record = registrationAttempts.get(ip);

  if (!record || now - record.windowStart > WINDOW_MS) {
    registrationAttempts.set(ip, { count: 1, windowStart: now });
    return next();
  }

  if (record.count >= MAX_ATTEMPTS) {
    return res.status(429).json({
      status: false,
      message: 'Too many registration attempts. Please try again in 10 seconds.',
    });
  }

  record.count++;
  next();
}

module.exports = { registrationRateLimit, getIp };
