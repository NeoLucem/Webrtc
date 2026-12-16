import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev -w client` serves the UI with hot reload and proxies the API,
// Socket.io and PeerJS to the HTTPS server on 3443 (start it first).
const target = 'https://localhost:3443';
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target, secure: false },
      '/socket.io': { target, secure: false, ws: true },
      '/peerjs': { target, secure: false, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
  test: { environment: 'node' },
});
