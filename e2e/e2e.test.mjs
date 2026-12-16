// End-to-end test: real server + real Chrome (fake camera/mic), several users in separate
// browser contexts. Covers chat, read receipts, files, voice notes, 1:1 and group video calls.
//   npm run test:e2e        (needs Google Chrome or Microsoft Edge installed)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { startServer } from '../server/src/app.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciras-e2e-'));
let srv, browser, base;
const users = {};
const suffix = Date.now().toString(36).slice(-5);

async function launch() {
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  for (const channel of [process.env.E2E_BROWSER, 'chrome', 'msedge'].filter(Boolean)) {
    try { return await chromium.launch({ channel, headless: process.env.HEADED !== '1', args }); } catch { /* try next */ }
  }
  return chromium.launch({ executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium', headless: true, args });
}

async function newUser(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${name} pageerror]`, e.message));
  await page.goto(base);
  await page.getByText('Create an account').click();
  await page.getByPlaceholder('e.g. alice').fill(`${name.toLowerCase()}${suffix}`);
  await page.getByPlaceholder('Shown to your contacts').fill(name);
  await page.locator('input[type=password]').fill('password1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByText('Connected', { exact: true }).waitFor();
  users[name] = page;
  return page;
}

async function openChatWith(page, name) {
  await page.getByTitle('New chat').click();
  await page.getByPlaceholder('Search people by name or username').fill(name.toLowerCase());
  await page.locator('.modal .chat-row', { hasText: name }).first().click();
  await page.locator('.chat-head', { hasText: name }).waitFor();
}

const openRow = (page, title) => page.locator('.sidebar .chat-row', { hasText: title }).first().click();

/** True once a <video> in the call grid is actually rendering frames. */
const remoteVideosPlaying = (page, n) => page.waitForFunction((count) => {
  const vids = [...document.querySelectorAll('.remote-video')];
  return vids.length >= count && vids.every((v) => v.readyState >= 2 && v.videoWidth > 0);
}, n, { timeout: 20000 });

before(async () => {
  srv = await startServer({ port: 0, host: '127.0.0.1', dataDir, certDir: path.join(dataDir, 'certs'), embeddedPgPort: 56000 + Math.floor(Math.random() * 2000), jwtSecret: 'e2e' });
  base = `https://localhost:${srv.port}`;
  browser = await launch();
});

after(async () => {
  await browser?.close();
  await srv?.close();
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
});

test('two people chat with live delivery, typing and read receipts', async () => {
  const alice = await newUser('Alice');
  const bob = await newUser('Bob');
  await openChatWith(alice, 'Bob');

  const box = alice.getByPlaceholder('Type a message');
  await box.fill('Hello Bob! 👋');
  await box.press('Enter');
  // the chat appears for Bob with the first message
  await bob.locator('.chat-row', { hasText: 'Alice' }).waitFor();

  const row = bob.locator('.sidebar .chat-row', { hasText: 'Alice' });
  await row.locator('.badge', { hasText: '1' }).waitFor();
  await row.click();
  await bob.locator('.bubble .text', { hasText: 'Hello Bob! 👋' }).waitFor();
  // Alice sees the blue double tick once Bob has read it
  await alice.locator('.msg-row.mine .tick.read').waitFor();

  // typing indicator
  await bob.getByPlaceholder('Type a message').fill('typing...');
  await alice.locator('.chat-head .subtitle.typing').waitFor();
  await bob.getByPlaceholder('Type a message').press('Enter');
  await alice.locator('.bubble .text', { hasText: 'typing...' }).waitFor();
});

test('file sharing between the two', async () => {
  const { Alice: alice, Bob: bob } = users;
  const tmp = path.join(dataDir, 'report.txt');
  fs.writeFileSync(tmp, 'quarterly numbers');
  await bob.locator('input[type=file]').setInputFiles(tmp);
  await bob.getByPlaceholder('Add a caption').fill('here you go');
  await bob.getByPlaceholder('Add a caption').press('Enter');
  const card = alice.locator('.file-card', { hasText: 'report.txt' });
  await card.waitFor();
  const href = await card.getAttribute('href');
  const body = await alice.evaluate((u) => fetch(u).then((r) => r.text()), href);
  assert.equal(body, 'quarterly numbers');
  await alice.locator('.bubble .text', { hasText: 'here you go' }).waitFor();

  // images render inline
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const img = path.join(dataDir, 'dot.png');
  fs.writeFileSync(img, png);
  await alice.locator('input[type=file]').setInputFiles(img);
  await alice.getByTitle('Send', { exact: true }).click();
  await bob.locator('.bubble.image img.media').waitFor();
});

test('voice message is recorded, sent and playable', async () => {
  const { Alice: alice, Bob: bob } = users;
  await alice.getByTitle('Record voice message').click();
  await alice.locator('.composer.recording').waitFor();
  await alice.waitForTimeout(1800);
  await alice.getByTitle('Send voice message').click();
  const voice = bob.locator('.bubble.voice').last();
  await voice.waitFor();
  await bob.waitForFunction(() => {
    const a = [...document.querySelectorAll('.bubble.voice audio')].pop();
    return a && a.readyState >= 1;
  }, null, { timeout: 10000 });
  const dur = await voice.locator('.voice-meta span').first().textContent();
  assert.match(dur, /^0:0[1-3]$/);
});

test('1:1 video call: ring, answer, media flows both ways, hang up, call logged', async () => {
  const { Alice: alice, Bob: bob } = users;
  await alice.getByTitle('Video call').click();
  await alice.locator('.call-status', { hasText: 'Ringing' }).waitFor();
  await bob.locator('.incoming').waitFor();
  await bob.getByTitle('Accept').click();
  await remoteVideosPlaying(alice, 1);
  await remoteVideosPlaying(bob, 1);
  await alice.locator('.call-status', { hasText: /^\d+:\d\d$/ }).waitFor();

  await bob.getByTitle('Mute').click();
  await alice.locator('.tile-name svg').waitFor(); // mic-off marker shows for Bob

  await alice.getByTitle('End call').click();
  await bob.locator('.call-screen').waitFor({ state: 'detached' });
  await bob.locator('.call-pill', { hasText: 'Video call' }).waitFor();
});

test('declined call shows as declined to the caller', async () => {
  const { Alice: alice, Bob: bob } = users;
  await bob.getByTitle('Voice call').click();
  await alice.locator('.incoming').waitFor();
  await alice.getByTitle('Decline').click();
  await bob.locator('.call-status', { hasText: /declined/i }).waitFor();
  await bob.locator('.call-screen').waitFor({ state: 'detached' });
});

test('group chat and three-way group video call', async () => {
  const { Alice: alice, Bob: bob } = users;
  const carol = await newUser('Carol');

  await alice.getByTitle('New group').click();
  await alice.getByPlaceholder('Group name').fill('Weekend plans');
  for (const n of ['Bob', 'Carol']) {
    await alice.getByPlaceholder('Add people').fill(n.toLowerCase());
    await alice.locator('.modal .chat-row', { hasText: n }).first().click();
  }
  await alice.getByRole('button', { name: /Create group/ }).click();
  await alice.locator('.chat-head', { hasText: 'Weekend plans' }).waitFor();
  await alice.getByPlaceholder('Type a message').fill('Group hello');
  await alice.getByPlaceholder('Type a message').press('Enter');

  for (const p of [bob, carol]) {
    await openRow(p, 'Weekend plans');
    await p.locator('.bubble .text', { hasText: 'Group hello' }).waitFor();
    await p.locator('.sender', { hasText: 'Alice' }).first().waitFor();
  }

  await alice.getByTitle('Video call').click();
  await bob.locator('.incoming').waitFor();
  await carol.locator('.incoming').waitFor();
  await bob.getByTitle('Accept').click();
  await carol.getByTitle('Accept').click();
  await remoteVideosPlaying(alice, 2);
  await remoteVideosPlaying(bob, 2);
  await remoteVideosPlaying(carol, 2);

  // one person leaving keeps the call going for the others
  await carol.getByTitle('End call').click();
  await alice.waitForFunction(() => document.querySelectorAll('.call-grid .tile').length === 1);
  assert.equal(await bob.locator('.call-screen').count(), 1);
  await alice.getByTitle('End call').click();
  await bob.locator('.call-screen').waitFor({ state: 'detached' });
});
