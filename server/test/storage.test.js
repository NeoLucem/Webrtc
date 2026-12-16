import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStorage } from '../src/storage.js';
import { fileKind } from '../src/api.js';

const read = async (stream) => { const parts = []; for await (const p of stream) parts.push(p); return Buffer.concat(parts); };

async function roundTrip(storage) {
  const tmp = path.join(os.tmpdir(), `ciras-st-${Date.now()}.bin`);
  fs.writeFileSync(tmp, 'abcdefghij');
  const key = `test/${Date.now()}.bin`;
  await storage.put(key, tmp, 10, 'application/octet-stream');
  assert.equal((await read((await storage.get(key)).stream)).toString(), 'abcdefghij');
  assert.equal((await read((await storage.get(key, { start: 2, end: 4 })).stream)).toString(), 'cde');
  await storage.remove(key);
  fs.rmSync(tmp);
}

test('disk storage stores, reads ranges and deletes', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciras-disk-'));
  const storage = await createStorage({ dataDir, minio: null });
  assert.equal(storage.kind, 'disk');
  await roundTrip(storage);
  await assert.rejects(storage.get('../../etc/passwd'), /bad key/);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('MinIO storage round trip', { skip: !process.env.MINIO_ENDPOINT && 'set MINIO_ENDPOINT to test against MinIO' }, async () => {
  const storage = await createStorage({
    dataDir: os.tmpdir(),
    minio: {
      endPoint: process.env.MINIO_ENDPOINT,
      port: Number(process.env.MINIO_PORT || 9000),
      useSSL: process.env.MINIO_USE_SSL === 'true',
      accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
      secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin',
      bucket: 'ciras-test',
    },
  });
  assert.equal(storage.kind, 'minio');
  await roundTrip(storage);
});

test('fileKind maps mime types to message types', () => {
  assert.equal(fileKind('image/jpeg'), 'image');
  assert.equal(fileKind('video/mp4'), 'video');
  assert.equal(fileKind('audio/mpeg'), 'audio');
  assert.equal(fileKind('audio/webm', true), 'voice');
  assert.equal(fileKind('application/pdf'), 'file');
});
