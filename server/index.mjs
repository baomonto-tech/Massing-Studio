import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DATA_DIR = path.join(__dirname, 'data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

function ensureDataDir(dir = DATA_DIR) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function sanitizeId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * Production static + multi-project persistence + optional AI render relay handler.
 */
export function createRequestHandler(options = {}) {
  const distDir = options.distDir || DIST_DIR;
  const dataDir = options.dataDir || DATA_DIR;
  ensureDataDir(dataDir);

  return async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    // 1. Health Check
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'massing-studio-server',
        hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
        hasComfyUrl: Boolean(process.env.COMFYUI_URL),
      });
      return;
    }

    // 2. List Saved Projects
    if (pathname === '/api/projects' && req.method === 'GET') {
      ensureDataDir(dataDir);
      const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('.json'));
      const projects = files
        .map((file) => {
          try {
            const raw = JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
            return {
              id: raw.id || file.replace(/\.json$/, ''),
              name: raw.site?.name || 'Untitled Project',
              city: raw.site?.city || '',
              scenarioCount: Array.isArray(raw.scenarios) ? raw.scenarios.length : 0,
              updatedAt: raw.updatedAt || Date.now(),
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      sendJson(res, 200, { projects });
      return;
    }

    // 3. Save / Update Project Snapshot on Disk
    if (pathname === '/api/projects' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!body.site || !Array.isArray(body.scenarios)) {
          sendJson(res, 400, { error: 'Expected { site, scenarios }' });
          return;
        }
        const id =
          sanitizeId(body.id) || `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const record = {
          id,
          updatedAt: Date.now(),
          site: body.site,
          scenarios: body.scenarios,
        };
        ensureDataDir(dataDir);
        fs.writeFileSync(path.join(dataDir, `${id}.json`), JSON.stringify(record, null, 2), 'utf8');
        sendJson(res, 200, { id, updatedAt: record.updatedAt });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid JSON' });
      }
      return;
    }

    // 4. Load / Delete Individual Project by ID
    const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projMatch) {
      const id = sanitizeId(projMatch[1]);
      const filePath = path.join(dataDir, `${id}.json`);
      if (req.method === 'GET') {
        if (!id || !fs.existsSync(filePath)) {
          sendJson(res, 404, { error: 'Project not found' });
          return;
        }
        const record = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        sendJson(res, 200, record);
        return;
      }
      if (req.method === 'DELETE') {
        if (id && fs.existsSync(filePath)) fs.unlinkSync(filePath);
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    // 5. Optional Server-Side Render Relay (keeps GEMINI_API_KEY / COMFYUI_URL off the client)
    if (pathname === '/api/render' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (process.env.COMFYUI_URL) {
          const upstream = await fetch(process.env.COMFYUI_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const data = await upstream.json();
          sendJson(res, upstream.status, data);
          return;
        }
        sendJson(res, 501, {
          error: 'No server-side render backend configured (set COMFYUI_URL or GEMINI_API_KEY).',
        });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : 'Render relay error' });
      }
      return;
    }

    // 6. Serve Static Production Bundle (dist/)
    const safeRel = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
    let targetPath = path.join(distDir, safeRel);
    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
      targetPath = path.join(distDir, 'index.html');
    }
    if (!fs.existsSync(targetPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('dist/ not built yet. Run "npm run build" first.');
      return;
    }
    const ext = path.extname(targetPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(targetPath).pipe(res);
  };
}

// Only bind port when run directly as a script (never during unit test imports)
const isDirectMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectMain) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '0.0.0.0';
  const server = http.createServer(createRequestHandler());
  server.listen(port, host, () => {
    console.log(`Massing Studio production server listening on http://${host}:${port}`);
  });
}
