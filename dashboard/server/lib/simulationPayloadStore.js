const mongoose = require('mongoose');

/**
 * MongoDB caps a single BSON document at 16 MB. A large plant (many process
 * areas) makes the SimulationHistory document — which carries the full
 * metadata (AAS package), simulationData and plcs — exceed that limit, so
 * savesimulation fails with HTTP 500. We stream the heavy fields into GridFS
 * (chunked storage) and keep only a reference on the document instead.
 */

const BUCKET_NAME = 'simulation_history_payloads';

// Inline below this; anything larger is offloaded to GridFS. Kept under the
// 16 MB BSON cap with headroom for the remaining SimulationHistory fields.
const MAX_INLINE_BYTES = 15 * 1024 * 1024;

function getBucket() {
    const db = mongoose.connection?.db;
    if (!db) {
        throw new Error('Mongo connection not ready for GridFS');
    }
    return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

function savePayloadToGridFS(key, json) {
    return new Promise((resolve, reject) => {
        const bucket = getBucket();
        const uploadStream = bucket.openUploadStream(`${key}.json`, {
            contentType: 'application/json',
            metadata: { key },
        });
        uploadStream.on('error', reject);
        uploadStream.on('finish', () => resolve(uploadStream.id.toString()));
        uploadStream.end(Buffer.from(json, 'utf8'));
    });
}

function loadPayloadFromGridFS(fileId) {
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

/**
 * If the document would exceed Mongo's 16 MB BSON cap, move heavy fields to
 * GridFS and keep a payloadFileId reference. Used by both final save and drafts.
 */
async function offloadHeavyFieldsIfNeeded(doc, keyPrefix) {
    const serialized = JSON.stringify(doc);
    if (Buffer.byteLength(serialized, 'utf8') <= MAX_INLINE_BYTES) {
        if (!doc.payloadFileId) doc.payloadFileId = null;
        return doc;
    }

    const bundle = {
        metadata: doc.metadata ?? null,
        simulationData: doc.simulationData ?? [],
        plcs: doc.plcs ?? [],
    };
    const key = `${keyPrefix || 'sim'}_${Date.now()}`;
    doc.payloadFileId = await savePayloadToGridFS(key, JSON.stringify(bundle));
    doc.metadata = doc.metadata?.draftSavedAt
        ? { draftSavedAt: doc.metadata.draftSavedAt, payloadOffloaded: true }
        : null;
    doc.simulationData = [];
    doc.plcs = [];
    return doc;
}

async function deletePayloadFromGridFS(fileId) {
    if (!fileId) return;
    try {
        const bucket = getBucket();
        const id = typeof fileId === 'string'
            ? new mongoose.Types.ObjectId(fileId)
            : fileId;
        await bucket.delete(id);
    } catch (err) {
        console.warn('[savesimulation] GridFS payload delete failed:', err.message);
    }
}

module.exports = {
    BUCKET_NAME,
    MAX_INLINE_BYTES,
    savePayloadToGridFS,
    loadPayloadFromGridFS,
    deletePayloadFromGridFS,
    offloadHeavyFieldsIfNeeded,
};
