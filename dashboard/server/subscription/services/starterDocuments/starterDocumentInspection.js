const zlib = require('zlib');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');

const MAX_INSPECTION_BYTES = 50 * 1024 * 1024;
const MIME_PDF = 'application/pdf';
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function readBoundedBinary(data, maxBytes = MAX_INSPECTION_BYTES) {
  const chunks = [];
  let count = 0;
  for await (const c of data) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    count += buf.byteLength;
    if (count > maxBytes) {
      throw new StarterDocumentDomainError('INSPECTION_TOO_LARGE', 'Document exceeds inspection limit');
    }
    chunks.push(buf);
  }
  if (!count) throw new StarterDocumentDomainError('EMPTY_UPLOAD', 'Empty document');
  return Buffer.concat(chunks, count);
}

function fail() {
  throw new StarterDocumentDomainError('FILE_SIGNATURE_INVALID', 'Document failed binary format inspection');
}

function validatePdf(buffer) {
  const b = Buffer.from(buffer);
  if (b.length < 12 || b.toString('ascii', 0, 5) !== '%PDF-' || !/^\d\.\d$/.test(b.toString('ascii', 5, 8))) fail();
  if (b.lastIndexOf(Buffer.from('%%EOF')) < 0 || b.lastIndexOf(Buffer.from('%%EOF')) < b.length - 1024) fail();
}

function readZipEntries(b) {
  const start = Math.max(0, b.length - 65557);
  let eocd = -1;
  for (let i = b.length - 22; i >= start; i--) {
    if (b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i + 20) === b.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) fail();
  const count = b.readUInt16LE(eocd + 10);
  const dirBytes = b.readUInt32LE(eocd + 12);
  const dirAt = b.readUInt32LE(eocd + 16);
  if (count < 3 || count > 4096 || dirAt + dirBytes > eocd) fail();
  const result = new Map();
  let pos = dirAt;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || b.readUInt32LE(pos) !== 0x02014b50) fail();
    const len = b.readUInt16LE(pos + 28);
    const extra = b.readUInt16LE(pos + 30);
    const comment = b.readUInt16LE(pos + 32);
    const name = b.toString('utf8', pos + 46, pos + 46 + len);
    if (name.includes('\\') || name.startsWith('/') || name.includes('\0')) fail();
    result.set(name, true);
    pos += 46 + len + extra + comment;
  }
  return result;
}

function validateOfficeZip(b, type) {
  if (b.length < 22 || b.readUInt32LE(0) !== 0x04034b50) fail();
  const entries = readZipEntries(b);
  if (!entries.has('[Content_Types].xml') || !entries.has('_rels/.rels')) fail();
  const main = type === MIME_DOCX ? 'word/document.xml' : 'xl/workbook.xml';
  if (!entries.has(main)) fail();
}

function inspectDocumentBinary(buffer, mime) {
  if (mime === MIME_PDF) {
    validatePdf(buffer);
    return { actualMime: MIME_PDF, byteLength: buffer.length };
  }
  if (mime === MIME_DOCX) {
    validateOfficeZip(buffer, MIME_DOCX);
    return { actualMime: MIME_DOCX, byteLength: buffer.length };
  }
  if (mime === MIME_XLSX) {
    validateOfficeZip(buffer, MIME_XLSX);
    return { actualMime: MIME_XLSX, byteLength: buffer.length };
  }
  throw new StarterDocumentDomainError('UNSUPPORTED_FILE_TYPE', 'Unsupported mime for inspection');
}

module.exports = {
  readBoundedBinary,
  inspectDocumentBinary,
  MIME_PDF,
};
