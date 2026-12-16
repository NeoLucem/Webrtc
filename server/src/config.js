import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');

// Tiny .env loader (no dependency): KEY=VALUE lines in the project root .env
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = process.env;

export function loadConfig(overrides = {}) {
  const dataDir = overrides.dataDir || env.DATA_DIR || path.join(ROOT, '.data');
  fs.mkdirSync(dataDir, { recursive: true });

  let jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    const secretFile = path.join(dataDir, 'jwt-secret');
    if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(48).toString('hex'));
    jwtSecret = fs.readFileSync(secretFile, 'utf8').trim();
  }

  return {
    port: Number(env.PORT || 3443),
    host: env.HOST || '0.0.0.0',
    https: (env.HTTPS ?? 'true') !== 'false',
    certDir: env.CERT_DIR || path.join(ROOT, 'certs'),
    dataDir,
    jwtSecret,
    // Postgres: use DATABASE_URL if given, else an embedded Postgres in .data/pg
    databaseUrl: env.DATABASE_URL || '',
    embeddedPgPort: Number(env.EMBEDDED_PG_PORT || 54329),
    // File storage: MinIO when MINIO_ENDPOINT is set, else local disk in .data/files
    minio: env.MINIO_ENDPOINT
      ? {
          endPoint: env.MINIO_ENDPOINT,
          port: Number(env.MINIO_PORT || 9000),
          useSSL: env.MINIO_USE_SSL === 'true',
          accessKey: env.MINIO_ACCESS_KEY || 'minioadmin',
          secretKey: env.MINIO_SECRET_KEY || 'minioadmin',
          bucket: env.MINIO_BUCKET || 'ciras-files',
        }
      : null,
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 100) * 1024 * 1024,
    clientDist: path.join(ROOT, 'client', 'dist'),
    ...overrides,
  };
}
