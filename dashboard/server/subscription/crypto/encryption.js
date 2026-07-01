const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

function getMasterKey() {
  const raw = process.env.MASTER_ENCRYPTION_KEY;
  if (!raw) throw new Error('MASTER_ENCRYPTION_KEY environment variable is required');
  return crypto.createHash('sha256').update(raw).digest();
}

function encrypt(plaintext) {
  const key = getMasterKey();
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
  if (!blob || !blob.ciphertext) throw new Error('Invalid encrypted blob');
  const key = getMasterKey();
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function maskSecret(value, visibleTail = 4) {
  if (!value || typeof value !== 'string' || value.length <= visibleTail) return '****';
  return `${'*'.repeat(Math.min(12, value.length - visibleTail))}${value.slice(-visibleTail)}`;
}

module.exports = { encrypt, decrypt, maskSecret, getMasterKey };
