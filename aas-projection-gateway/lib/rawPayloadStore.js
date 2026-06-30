const mongoose = require('mongoose');

/**
 * Mongo caps a single BSON document at 16 MB. Large simulations (many process
 * areas) produce raw payloads above that limit, so we stream them into GridFS
 * (chunked storage) instead of inlining them in the RawRequest document.
 */

const BUCKET_NAME = 'aas_gateway_raw_payloads';

// Inline payloads below this; anything larger goes to GridFS. Kept under the
// 16 MB BSON cap with headroom for the other RawRequest fields.
const MAX_INLINE_BYTES = 15 * 1024 * 1024;

function getBucket() {
    const db = mongoose.connection?.db;
    if (!db) {
        throw new Error('Mongo connection not ready for GridFS');
    }
    return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

function saveRawPayloadToGridFS(jobId, json) {
    return new Promise((resolve, reject) => {
        const bucket = getBucket();
        const uploadStream = bucket.openUploadStream(`${jobId}.json`, {
            contentType: 'application/json',
            metadata: { jobId },
        });
        uploadStream.on('error', reject);
        uploadStream.on('finish', () => resolve(uploadStream.id.toString()));
        uploadStream.end(Buffer.from(json, 'utf8'));
    });
}

function loadRawPayloadFromGridFS(fileId) {
    return new Promise((resolve, reject) => {
        const bucket = getBucket();
        const id = typeof fileId === 'string'
            ? new mongoose.Types.ObjectId(fileId)
            : fileId;
        const chunks = [];
        bucket.openDownloadStream(id)
            .on('data', (chunk) => chunks.push(chunk))
            .on('error', reject)
            .on('end', () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                } catch (err) {
                    reject(err);
                }
            });
    });
}

async function deleteRawPayloadFromGridFS(fileId) {
    if (!fileId) return;
    try {
        const bucket = getBucket();
        const id = typeof fileId === 'string'
            ? new mongoose.Types.ObjectId(fileId)
            : fileId;
        await bucket.delete(id);
    } catch (err) {
        console.warn('[aas-gateway] GridFS raw payload delete failed:', err.message);
    }
}

module.exports = {
    BUCKET_NAME,
    MAX_INLINE_BYTES,
    saveRawPayloadToGridFS,
    loadRawPayloadFromGridFS,
    deleteRawPayloadFromGridFS,
};
