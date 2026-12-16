import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

/**
 * Storage drivers share one interface:
 *   put(key, filePath, size, mime)  -> stores the temp upload under key
 *   get(key, range?)                -> { stream } readable stream (optionally a byte range)
 *   remove(key)
 */

export async function createStorage(config) {
  if (config.minio) return createMinioStorage(config.minio);
  return createDiskStorage(path.join(config.dataDir, 'files'));
}

async function createMinioStorage(opts) {
  const Minio = await import('minio');
  const client = new Minio.Client({
    endPoint: opts.endPoint,
    port: opts.port,
    useSSL: opts.useSSL,
    accessKey: opts.accessKey,
    secretKey: opts.secretKey,
  });
  const exists = await client.bucketExists(opts.bucket).catch(() => false);
  if (!exists) await client.makeBucket(opts.bucket);
  return {
    kind: 'minio',
    async put(key, filePath, size, mime) {
      await client.fPutObject(opts.bucket, key, filePath, { 'Content-Type': mime });
    },
    async get(key, range) {
      if (range) {
        const stream = await client.getPartialObject(opts.bucket, key, range.start, range.end - range.start + 1);
        return { stream };
      }
      return { stream: await client.getObject(opts.bucket, key) };
    },
    async remove(key) {
      await client.removeObject(opts.bucket, key);
    },
  };
}

function createDiskStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const resolve = (key) => {
    const p = path.resolve(dir, key);
    if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error('bad key');
    return p;
  };
  return {
    kind: 'disk',
    async put(key, filePath) {
      const dest = resolve(key);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await pipeline(fs.createReadStream(filePath), fs.createWriteStream(dest));
    },
    async get(key, range) {
      const p = resolve(key);
      return { stream: fs.createReadStream(p, range ? { start: range.start, end: range.end } : undefined) };
    },
    async remove(key) {
      fs.rmSync(resolve(key), { force: true });
    },
  };
}
