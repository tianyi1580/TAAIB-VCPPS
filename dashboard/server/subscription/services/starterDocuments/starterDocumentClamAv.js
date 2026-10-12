const net = require('net');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');

async function scanBytes(chunks) {
  const socketPath = (process.env.STARTER_DOC_CLAMAV_SOCKET || process.env.CLAMAV_SOCKET || '').trim();
  if (!socketPath) {
    if (process.env.STARTER_DOC_ALLOW_INSPECTION_ONLY === 'true') {
      return 'clean';
    }
    throw new StarterDocumentDomainError('SCANNER_UNAVAILABLE', 'ClamAV is not configured');
  }

  const buffers = [];
  for await (const chunk of chunks) {
    buffers.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const payload = Buffer.concat(buffers);
  if (!payload.length) {
    throw new StarterDocumentDomainError('EMPTY_UPLOAD', 'Empty document');
  }

  return new Promise((resolve, reject) => {
    const client = net.createConnection({ path: socketPath }, () => {
      client.write('zINSTREAM\0');
      const len = Buffer.alloc(4);
      len.writeUInt32BE(payload.length, 0);
      client.write(len);
      client.write(payload);
      client.write(Buffer.alloc(4));
    });
    let data = '';
    client.setTimeout(Number(process.env.STARTER_DOC_CLAMAV_TIMEOUT_MS || 120000));
    client.on('data', (d) => { data += d.toString('utf8'); });
    client.on('timeout', () => {
      client.destroy();
      reject(new StarterDocumentDomainError('SCANNER_UNAVAILABLE', 'ClamAV scan timed out'));
    });
    client.on('error', (err) => {
      reject(new StarterDocumentDomainError('SCANNER_UNAVAILABLE', err.message || 'ClamAV connection failed'));
    });
    client.on('end', () => {
      const line = data.trim();
      if (line.endsWith('OK')) return resolve('clean');
      if (line.includes('FOUND')) return resolve('infected');
      reject(new StarterDocumentDomainError('SCANNER_INVALID_RESULT', 'Unrecognized ClamAV response'));
    });
  });
}

module.exports = { scanBytes };
