import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { spawn } from 'node:child_process';
import net from 'node:net';

let embedded = null;

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  about         TEXT NOT NULL DEFAULT 'Hey there! I am using CIRAS Chat.',
  avatar_color  TEXT NOT NULL,
  last_seen     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id          SERIAL PRIMARY KEY,
  type        TEXT NOT NULL CHECK (type IN ('direct','group')),
  name        TEXT,
  direct_key  TEXT UNIQUE,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  last_read_id    BIGINT NOT NULL DEFAULT 0,
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS conversation_members_user ON conversation_members(user_id);

CREATE TABLE IF NOT EXISTS files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id   INT REFERENCES users(id) ON DELETE SET NULL,
  conversation_id INT REFERENCES conversations(id) ON DELETE CASCADE,
  object_key    TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size          BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INT REFERENCES users(id) ON DELETE SET NULL,
  type            TEXT NOT NULL CHECK (type IN ('text','image','video','audio','voice','file','call','system')),
  body            TEXT NOT NULL DEFAULT '',
  file_id         UUID REFERENCES files(id) ON DELETE SET NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_id ON messages(conversation_id, id DESC);

CREATE TABLE IF NOT EXISTS calls (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  initiator_id    INT REFERENCES users(id) ON DELETE SET NULL,
  media           TEXT NOT NULL CHECK (media IN ('audio','video')),
  status          TEXT NOT NULL DEFAULT 'ringing',
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at     TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ
);
`;

async function startEmbedded(config) {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const databaseDir = path.join(config.dataDir, 'pg');
  const fresh = !fs.existsSync(path.join(databaseDir, 'PG_VERSION'));
  embedded = new EmbeddedPostgres({
    databaseDir,
    user: 'ciras',
    password: 'ciras',
    port: config.embeddedPgPort,
    persistent: true,
    // UTF-8 regardless of the Windows locale (default would be WIN1252, which rejects emoji)
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: (e) => { if (process.env.DEBUG_PG) console.error('[pg]', e); },
  });
  if (fresh) await embedded.initialise();
  // A previous crashed run can leave a stale pid file behind
  const pid = path.join(databaseDir, 'postmaster.pid');
  if (fs.existsSync(pid)) {
    try { await probe(config); return; } catch { fs.rmSync(pid, { force: true }); }
  }
  if (await portInUse(config.embeddedPgPort)) {
    throw new Error(`Port ${config.embeddedPgPort} is already in use, so the embedded PostgreSQL cannot start. `
      + 'Stop whatever is using it, or set EMBEDDED_PG_PORT to another port.');
  }
  await embedded.start();
  await embedded.createDatabase('ciras').catch(() => {}); // no-op if it already exists
}

function embeddedUrl(config) {
  return `postgres://ciras:ciras@127.0.0.1:${config.embeddedPgPort}/ciras`;
}

async function probe(config) {
  const c = new pg.Client({ connectionString: embeddedUrl(config), connectionTimeoutMillis: 3000 });
  await c.connect();
  await c.end();
}

export async function connectDb(config) {
  let url = config.databaseUrl;
  if (!url) {
    await startEmbedded(config);
    url = embeddedUrl(config);
  }
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  await pool.query(SCHEMA);
  return pool;
}

/**
 * Stops the embedded Postgres cleanly with `pg_ctl stop -m fast`.
 * (embedded-postgres' own stop() force-kills on Windows and leaves pipes open.)
 */
export async function stopEmbedded() {
  if (!embedded) return;
  const e = embedded;
  embedded = null;
  const proc = e.process;
  try {
    const { pg_ctl } = await import(`@embedded-postgres/${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`);
    const exited = proc && proc.exitCode === null ? new Promise((r) => proc.once('exit', r)) : Promise.resolve();
    await new Promise((resolve, reject) => {
      const c = spawn(pg_ctl, ['stop', '-D', e.options.databaseDir, '-m', 'fast', '-w', '-t', '20'], { stdio: 'ignore', windowsHide: true });
      c.once('error', reject);
      c.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('pg_ctl exited with ' + code))));
    });
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  } catch (err) {
    if (process.env.DEBUG_PG) console.error('pg_ctl stop failed', err);
    if (proc && proc.exitCode === null) await e.stop().catch(() => {});
  }
  if (proc) {
    proc.stdout?.destroy();
    proc.stderr?.destroy();
    proc.stdin?.destroy();
  }
  e.process = undefined;
}

function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(1000, () => { s.destroy(); resolve(false); });
  });
}
