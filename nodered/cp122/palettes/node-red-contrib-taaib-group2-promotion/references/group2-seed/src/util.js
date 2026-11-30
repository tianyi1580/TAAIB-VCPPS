'use strict';
const crypto = require('node:crypto');
class EngineError extends Error {
  constructor(code, message, details = undefined) { super(message); this.name = 'EngineError'; this.code = code; if (details !== undefined) this.details = details; }
}
function assert(condition, code, message) { if (!condition) throw new EngineError(code, message); }
function plain(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (plain(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
function serialize(value) { return JSON.stringify(canonical(value)); }
function digest(value) { return crypto.createHash('sha256').update(serialize(value)).digest('hex'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function safeId(id, field) { assert(typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id) && !['__proto__','prototype','constructor'].includes(id), 'IDENTIFIER_INVALID', `${field} must be 1–128 safe characters`); return id; }
function finiteNumber(n, field) { assert(typeof n === 'number' && Number.isFinite(n), 'NUMBER_INVALID', `${field} must be finite`); return n; }
module.exports = { EngineError, assert, plain, canonical, serialize, digest, clone, safeId, finiteNumber };
