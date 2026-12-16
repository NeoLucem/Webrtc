import os from 'node:os';
import { startServer } from './app.js';

const srv = await startServer();
const scheme = srv.config.https ? 'https' : 'http';
console.log(`\nCIRAS Chat is running`);
console.log(`  Local:   ${scheme}://localhost:${srv.port}`);
for (const list of Object.values(os.networkInterfaces())) {
  for (const ni of list || []) {
    if (ni.family === 'IPv4' && !ni.internal) console.log(`  Network: ${scheme}://${ni.address}:${srv.port}`);
  }
}
console.log(`  Files stored in: ${srv.storage.kind === 'minio' ? 'MinIO' : 'local disk (.data/files) - set MINIO_ENDPOINT to use MinIO'}`);
console.log(`  Database: ${srv.config.databaseUrl ? 'DATABASE_URL' : 'embedded PostgreSQL (.data/pg)'}\n`);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('Shutting down...');
  await srv.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
