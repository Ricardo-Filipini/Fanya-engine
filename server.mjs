import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

function safeResolveDistPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const normalized = path.posix.normalize(decoded.replace(/\\/g, '/'));
  const rel = normalized.replace(/^\/+/, '');
  const candidate = path.resolve(DIST_DIR, rel);
  if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
    return null;
  }
  return candidate;
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    return sendText(res, 405, 'Method Not Allowed');
  }

  const rawUrl = req.url || '/';
  const pathname = rawUrl.split('?')[0];

  if (pathname === '/healthz') {
    return sendText(res, 200, 'ok');
  }

  if (pathname === '/api/health') {
    return sendText(
      res,
      200,
      JSON.stringify({ ok: true, service: 'fanya-engine-3d', version: '2.1.0' }),
      'application/json; charset=utf-8',
    );
  }

  // Explicitly guard against raw path traversal patterns before normalize
  if (pathname.includes('..') || pathname.toLowerCase().includes('%2e%2e')) {
    return sendText(res, 403, 'Forbidden');
  }

  const resolved = safeResolveDistPath(pathname === '/' ? '/index.html' : pathname);
  if (!resolved) {
    return sendText(res, 403, 'Forbidden');
  }

  let filePath = resolved;
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch {
    // SPA fallback only for extensionless routes; missing static assets return 404
    const ext = path.extname(pathname);
    if (ext && ext !== '.html') {
      return sendText(res, 404, 'Not Found');
    }
    filePath = path.join(DIST_DIR, 'index.html');
    try {
      stat = fs.statSync(filePath);
    } catch {
      return sendText(res, 503, 'Build not found. Run pnpm build first.');
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const isAsset = filePath.startsWith(path.join(DIST_DIR, 'assets') + path.sep);
  const cacheControl =
    ext === '.html' ? 'no-cache' : isAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';

  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
    else res.destroy();
  });
  stream.pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Fanya Engine 3D listening on http://${HOST}:${PORT}`);
});
