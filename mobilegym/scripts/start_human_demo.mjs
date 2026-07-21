import fs from 'fs';
import { fileURLToPath } from 'url';
import { preview } from 'vite';

const host = String(process.env.MOBILEGYM_HUMAN_HOST || '127.0.0.1').trim();
const port = Number(process.env.MOBILEGYM_HUMAN_PORT || 3003);
const token = String(process.env.MOBILEGYM_HUMAN_TOKEN || '').trim();
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1']);
const requireToken = !loopbackHosts.has(host) && process.env.MOBILEGYM_HUMAN_REQUIRE_TOKEN !== '0';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid MOBILEGYM_HUMAN_PORT: ${process.env.MOBILEGYM_HUMAN_PORT}`);
}

if (requireToken && !token) {
  throw new Error('MOBILEGYM_HUMAN_TOKEN is required when human exploration binds outside loopback.');
}

if (requireToken) {
  process.env.MOBILEGYM_HUMAN_REQUIRE_TOKEN = '1';
} else {
  process.env.MOBILEGYM_HUMAN_REQUIRE_TOKEN = '0';
}

const humanIndex = fileURLToPath(new URL('../dist/web/index.html', import.meta.url));
if (!fs.existsSync(humanIndex)) {
  throw new Error('Production human demo is missing. Run `npm run build` before `npm run dev:human`.');
}

const server = await preview({
  preview: {
    host,
    port,
    strictPort: true,
    allowedHosts: true,
  },
});

server.printUrls();

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await new Promise((resolve) => server.httpServer.close(resolve));
  process.exit(0);
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
