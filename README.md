# CIRAS Chat

A WhatsApp Web style messenger: 1:1 and group chats, voice and video calls (1:1 and group), voice messages, file and photo sharing, ringtones, read receipts, typing indicators and online presence. Everything runs over HTTPS.

![Chat](docs/screenshot-chat.png)

| Incoming call | Video call |
|---|---|
| ![Incoming](docs/screenshot-incoming.png) | ![Call](docs/screenshot-call.png) |

## Run it

Needs Node.js 22 or newer. Nothing else to install: PostgreSQL ships as an npm package and starts automatically.

```powershell
npm install
npm run build
npm start
```

Open **https://localhost:3443**. The certificate is self-signed, so the browser warns once: choose *Advanced → Continue*. Create two accounts (for example one in a normal window and one in a private window), start a chat from the speech-bubble icon, and try calling.

From another device on the same Wi-Fi, use one of the `Network:` addresses printed at startup (for example `https://192.168.1.20:3443`) and accept the certificate warning there too. Allow Windows Firewall access for Node.js when asked.

## Features

| Feature | How it works |
|---|---|
| 1:1 and group chat | Socket.io for live delivery; history in PostgreSQL with paging |
| Read receipts, typing, online / last seen | Socket.io events; grey tick = sent, blue double tick = read by everyone |
| Groups | Create, add members (admins), leave (admin rights pass on) |
| Voice and video calls | WebRTC media peer-to-peer via **PeerJS**; ringing, accept, decline, busy, missed, timeout via Socket.io. Group calls are a mesh (good for up to ~6 people). Mute, camera on/off, call log in the chat and a Calls tab |
| Voice messages | Hold-free recorder (tap mic, tap send), waveform player with seeking and 1× / 1.5× / 2× speed |
| Files and photos | Attach button, drag-and-drop or paste; images and videos show inline; downloads support range requests. Stored in **MinIO** (or on disk when MinIO is not configured) |
| Ringtones and sounds | Incoming ringtone, outgoing ringback, hang-up tone, message chime, all synthesized with the Web Audio API (no audio files). Desktop notifications when the tab is hidden |
| HTTPS | Self-signed certificate generated into `certs/` covering localhost and your LAN IPs. Replace `certs/key.pem` and `certs/cert.pem` with real ones for production |
| Mobile | Responsive single-pane layout under 760 px |

## Architecture

```
client/  React 19 + Vite. PeerJS client, socket.io-client
server/  Node + Express 5
  src/app.js        HTTPS server, wires everything together, serves client/dist
  src/api.js        REST: auth (JWT + httpOnly cookie), users, chats, groups, uploads, file download, call history
  src/realtime.js   Socket.io: messages, receipts, typing, presence, call signaling state machine
  src/db.js         PostgreSQL (embedded by default, or DATABASE_URL) + schema
  src/storage.js    MinIO driver, or local-disk driver
  PeerJS server mounted at /peerjs on the same HTTPS port
```

One port (3443) carries the web app, the REST API, Socket.io and PeerJS.

## Configuration

Copy `.env.example` to `.env`. The useful settings:

- `DATABASE_URL` to use your own PostgreSQL instead of the embedded one.
- `MINIO_ENDPOINT` (plus port and keys) to store files in MinIO.
- `ICE_SERVERS` to add a TURN server. Without TURN, calls work on the same network and across most home routers, but can fail between strict corporate or mobile networks.

### Using MinIO

The server uses MinIO whenever `MINIO_ENDPOINT` is set, and creates the bucket itself. MinIO stopped publishing free prebuilt binaries in October 2025, so pick one of:

- **Docker**: `docker run -p 9000:9000 -p 9001:9001 minio/minio server /data --console-address :9001`
- **Build it**: `scripts/setup-minio.ps1` downloads a portable Go toolchain into `.tools/` and builds MinIO from source (no admin rights). Then run `.tools\bin\minio.exe server .data\minio` and set `MINIO_ENDPOINT=127.0.0.1` in `.env`.

Until then files are stored in `.data/files`, with the same features.

## Tests

```powershell
npm test
```
Server integration tests (25: auth, chats, groups, uploads and ranges, access control, live delivery, presence, and every call path: answer, decline, timeout, cancel, busy, group join and leave) plus client unit tests (18). They start their own temporary database.

```powershell
npm run test:e2e
```
Browser end-to-end tests in your installed Chrome or Edge with a fake camera and microphone: two and three users chatting, read receipts, typing, file and image sharing, recording and playing a voice message, a 1:1 video call with media flowing both ways, a declined call, and a three-way group video call.

The MinIO storage test runs only when `MINIO_ENDPOINT` is set.

## Development

```powershell
npm run dev
```
Runs the server with auto-restart. For hot-reloading UI, also run `npm run dev -w client` and open http://localhost:5173 (it proxies to the server).

## Data

Everything lives in `.data/` (database, uploaded files, JWT secret). Delete that folder to start fresh.

Stop the server with Ctrl+C so it shuts PostgreSQL down cleanly. If the server was killed hard and the next start says port 54329 is in use, end the leftover `postgres.exe` processes in Task Manager (or set `EMBEDDED_PG_PORT`).

## Known limits

- Group calls use a mesh, so each person sends their video to everyone; beyond ~6 people you would want an SFU (e.g. mediasoup or LiveKit).
- No end-to-end encryption of stored messages (calls are encrypted in transit by WebRTC, everything else by HTTPS).
- `npm audit` flags two advisories in packages pulled in by the MinIO client (`decode-uri-component`, `stream-json`); they only parse responses from your own MinIO server.
