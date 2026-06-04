const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function getMasterKey() {
  const raw = process.env.SUBSCRIPTION_ENCRYPTION_KEY || process.env.SUBSCRIPTION_MASTER_KEY;
  if (!raw) {
    return null;
  }
  return crypto.createHash('sha256').update(raw).digest();
}

function encrypt(plaintext) {
  const key = getMasterKey();
  if (!key) {
    throw new Error('SUBSCRIPTION_ENCRYPTION_KEY is required to store payment credentials');
  }
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function decrypt(blob) {
  const key = getMasterKey();
  if (!key || !blob?.ciphertext) {
    throw new Error('Cannot decrypt payment credentials');
  }
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function maskSecret(value, visibleTail = 4) {
  if (!value || typeof value !== 'string') return '****';
  if (value.length <= visibleTail) return '****';
  return `${'*'.repeat(Math.min(12, value.length - visibleTail))}${value.slice(-visibleTail)}`;
}

module.exports = { encrypt, decrypt, maskSecret, getMasterKey };
