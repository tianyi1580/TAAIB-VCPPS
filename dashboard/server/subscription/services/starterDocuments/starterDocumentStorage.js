const path = require('path');
const { createHash } = require('crypto');
const { constants, promises: fs } = require('fs');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const { storageKeyParts, newManagedStorageKey } = require('./starterDocumentIdentifiers');

const MAX_PREVIEW_BYTES = 100 * 1024 * 1024;
const MAX_ORIGINAL_BYTES = 50 * 1024 * 1024;
const READ_BUFFER_BYTES = 64 * 1024;

function requireSafeDirMode(mode) {
  if ((mode & 0o077) !== 0) {
    throw new StarterDocumentDomainError('INSECURE_STORAGE_PERMISSIONS', 'Managed document directories must not permit group/other access');
  }
}

class LinuxManagedDocumentStorage {
  constructor(root) {
    this.root = path.resolve(root);
  }

  static async open(root) {
    if (typeof root !== 'string' || !path.isAbsolute(root) || path.normalize(root) === path.parse(root).root) {
      throw new StarterDocumentDomainError('INVALID_STORAGE_ROOT', 'Private storage root must be a non-root absolute directory');
    }
    const instance = new LinuxManagedDocumentStorage(root);
    await instance.prepare();
    return instance;
  }

  async prepare() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const s = await fs.lstat(this.root);
    if (!s.isDirectory() || s.isSymbolicLink()) {
      throw new StarterDocumentDomainError('INVALID_STORAGE_ROOT', 'Managed storage root may not be a symlink');
    }
    requireSafeDirMode(s.mode);
    for (const kind of ['originals', 'previews']) {
      const dir = path.join(this.root, kind);
      try {
        await fs.mkdir(dir, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const ds = await fs.lstat(dir);
      if (!ds.isDirectory() || ds.isSymbolicLink()) {
        throw new StarterDocumentDomainError('INVALID_STORAGE_ROOT', 'Managed storage subdirectory may not be a symlink');
      }
      requireSafeDirMode(ds.mode);
    }
  }

  async filePath(key, expectedKind) {
    const { kind, filename } = storageKeyParts(key, expectedKind);
    await this.prepare();
    return path.join(this.root, kind, filename);
  }

  async writeImmutable(key, input, maxBytes, expectedKind) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_PREVIEW_BYTES) {
      throw new StarterDocumentDomainError('INVALID_STORAGE_LIMIT', 'Invalid maximum upload size');
    }
    const target = await this.filePath(key, expectedKind);
    const flags = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW;
    const handle = await fs.open(target, flags, 0o600);
    let wrote = false;
    let count = 0;
    const digest = createHash('sha256');
    try {
      for await (const chunk of input) {
        if (!(chunk instanceof Uint8Array) && !Buffer.isBuffer(chunk)) {
          throw new StarterDocumentDomainError('INVALID_UPLOAD_CHUNK', 'Upload must be binary data');
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        count += buf.byteLength;
        if (count > maxBytes || !Number.isSafeInteger(count)) {
          throw new StarterDocumentDomainError('UPLOAD_TOO_LARGE', 'File exceeded byte budget');
        }
        digest.update(buf);
        await handle.write(buf);
      }
      if (count === 0) {
        throw new StarterDocumentDomainError('EMPTY_UPLOAD', 'Empty documents are not supported');
      }
      await handle.sync();
      wrote = true;
      return { sizeBytes: count, sha256: digest.digest('hex') };
    } finally {
      await handle.close();
      if (!wrote) await fs.unlink(target).catch(() => undefined);
    }
  }

  putStagedOriginal({ generatedStorageKey, input, maxBytes }) {
    const cap = Math.min(maxBytes || MAX_ORIGINAL_BYTES, MAX_ORIGINAL_BYTES);
    return this.writeImmutable(generatedStorageKey, input, cap, 'originals');
  }

  putPreparedPreview({ generatedStorageKey, input, maxBytes }) {
    return this.writeImmutable(generatedStorageKey, input, maxBytes || MAX_PREVIEW_BYTES, 'previews');
  }

  async *readObject(key, kind, maxBytes) {
    const target = await this.filePath(key, kind);
    const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
        throw new StarterDocumentDomainError('INVALID_MANAGED_FILE', 'Invalid managed document file');
      }
      const buffer = Buffer.allocUnsafe(READ_BUFFER_BYTES);
      while (true) {
        const { bytesRead } = await handle.read(buffer, 0, READ_BUFFER_BYTES, null);
        if (!bytesRead) return;
        yield Buffer.from(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  }

  // Must return the async generator directly (not a Promise) so callers can for-await it.
  streamApprovedPreview(previewStorageKey) {
    return this.readObject(previewStorageKey, 'previews', MAX_PREVIEW_BYTES);
  }

  streamOriginalForWorker(originalStorageKey) {
    return this.readObject(originalStorageKey, 'originals', MAX_ORIGINAL_BYTES);
  }

  async removeTemporaryObject(generatedStorageKey) {
    const target = await this.filePath(generatedStorageKey);
    try {
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new StarterDocumentDomainError('INVALID_STORAGE_OBJECT', 'Temporary object must be an ordinary file');
      }
      await fs.unlink(target);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

module.exports = {
  LinuxManagedDocumentStorage,
  newManagedStorageKey,
  MAX_ORIGINAL_BYTES,
  MAX_PREVIEW_BYTES,
};
