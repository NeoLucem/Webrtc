// Produces docs/screenshot-*.png (used in the README). Run: node e2e/screenshots.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { chromium } from 'playwright-core';
import { startServer } from '../server/src/app.js';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciras-shots-'));
const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir, certDir: path.join(dataDir, 'certs'), embeddedPgPort: 58500, jwtSecret: 'x' });
const base = `https://localhost:${srv.port}`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const out = path.resolve('docs');
async function user(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2, colorScheme: 'light' });
  const p = await ctx.newPage(); await p.goto(base);
  await p.getByText('Create an account').click();
  await p.getByPlaceholder('e.g. alice').fill(name.split(' ')[0].toLowerCase());
  await p.getByPlaceholder('Shown to your contacts').fill(name);
  await p.locator('input[type=password]').fill('password1');
  await p.getByRole('button', { name: 'Create account' }).click();
  await p.getByText('Connected', { exact: true }).waitFor();
  return p;
}
const a = await user('Alice Moreau'); const b = await user('Bob Okafor'); const c = await user('Chen Wei');
await a.getByTitle('New chat').click(); await a.getByPlaceholder('Search people by name or username').fill('bob');
await a.locator('.modal .chat-row').first().click();
const say = async (p, t) => { await p.getByPlaceholder('Type a message').fill(t); await p.getByPlaceholder('Type a message').press('Enter'); await p.waitForTimeout(250); };
await say(a, 'Hey Bob! Are we still on for Saturday?');
await b.locator('.sidebar .chat-row').first().click();
await say(b, 'Yes! I booked the court for 10am 🎾');
const f = path.join(dataDir, 'Court booking.pdf'); fs.writeFileSync(f, '%PDF-1.4 demo');
await b.locator('input[type=file]').setInputFiles(f); await b.getByTitle('Send', { exact: true }).click(); await b.waitForTimeout(400);
await a.getByTitle('Record voice message').click(); await a.waitForTimeout(2200); await a.getByTitle('Send voice message').click(); await a.waitForTimeout(600);
await say(a, 'Perfect, see you there 👍');
await a.getByTitle('New group').click(); await a.getByPlaceholder('Group name').fill('Weekend tennis');
for (const n of ['bob', 'chen']) { await a.getByPlaceholder('Add people').fill(n); await a.locator('.modal .chat-row', { hasText: '@' + n }).first().click(); }
await a.getByRole('button', { name: /Create group/ }).click();
await say(a, 'Made a group so Chen can join too');
await c.locator('.sidebar .chat-row').first().click(); await say(c, 'Count me in!');
await a.locator('.sidebar .chat-row', { hasText: 'Bob' }).click(); await b.waitForTimeout(800);
await a.screenshot({ path: path.join(out, 'screenshot-chat.png') });
await a.getByTitle('Video call').click(); await b.locator('.incoming').waitFor(); await b.waitForTimeout(300);
await b.screenshot({ path: path.join(out, 'screenshot-incoming.png') });
await b.getByTitle('Accept').click();
await a.waitForFunction(() => [...document.querySelectorAll('.remote-video')].some((v) => v.videoWidth > 0), null, { timeout: 20000 });
await a.waitForTimeout(1500);
await a.screenshot({ path: path.join(out, 'screenshot-call.png') });
await a.getByTitle('End call').click();
await browser.close(); await srv.close(); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0);
