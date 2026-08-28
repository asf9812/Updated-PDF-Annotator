import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

await import('./www/assets/build-info.js');
const BUILD_INFO = globalThis.PDF_STUDIO_BUILD;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WWW_ROOT = path.join(__dirname, 'www');
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY = 24 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, value) {
  const data = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

async function readJson(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) {
      const e = new Error('Request body is too large');
      e.status = 413;
      throw e;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    const e = new Error('Invalid JSON request body');
    e.status = 400;
    throw e;
  }
}

function safeModel(value) {
  const model = String(value || '').trim();
  return /^[A-Za-z0-9._:-]{1,120}$/.test(model) ? model : '';
}

async function proxyGemini(req, res) {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) return sendJson(res, 503, { error: { message: 'Hosted Gemini secret is not configured.' } });
  const body = await readJson(req);
  const model = safeModel(body?.model);
  if (!model || !body?.request || typeof body.request !== 'object') {
    return sendJson(res, 400, { error: { message: 'A valid Gemini model and request payload are required.' } });
  }
  const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key
    },
    body: JSON.stringify(body.request)
  });
  const text = await upstream.text();
  const respHeaders = {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) respHeaders['Retry-After'] = retryAfter;
  res.writeHead(upstream.status, respHeaders);
  res.end(text);
}

async function proxyOpenAI(req, res) {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (!key) return sendJson(res, 503, { error: { message: 'Hosted OpenAI secret is not configured.' } });
  const body = await readJson(req);
  if (!body?.request || typeof body.request !== 'object') {
    return sendJson(res, 400, { error: { message: 'A valid OpenAI request payload is required.' } });
  }
  const upstream = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`
    },
    body: JSON.stringify(body.request)
  });
  const text = await upstream.text();
  const respHeaders = {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) respHeaders['Retry-After'] = retryAfter;
  res.writeHead(upstream.status, respHeaders);
  res.end(text);
}


function publicFirebaseConfig() {
  let fromJson = null;
  const raw = String(process.env.FIREBASE_CONFIG_JSON || '').trim();
  if (raw) {
    try { fromJson = JSON.parse(raw); } catch { fromJson = null; }
  }
  const config = {
    apiKey: String(fromJson?.apiKey || process.env.FIREBASE_API_KEY || '').trim(),
    authDomain: String(fromJson?.authDomain || process.env.FIREBASE_AUTH_DOMAIN || '').trim(),
    projectId: String(fromJson?.projectId || process.env.FIREBASE_PROJECT_ID || '').trim(),
    appId: String(fromJson?.appId || process.env.FIREBASE_APP_ID || '').trim()
  };
  for (const [key, envName] of [['storageBucket','FIREBASE_STORAGE_BUCKET'], ['messagingSenderId','FIREBASE_MESSAGING_SENDER_ID'], ['measurementId','FIREBASE_MEASUREMENT_ID']]) {
    const value = String(fromJson?.[key] || process.env[envName] || '').trim();
    if (value) config[key] = value;
  }
  return config.apiKey && config.authDomain && config.projectId && config.appId ? config : null;
}

function apiStatus(res) {
  sendJson(res, 200, {
    ok: true,
    app: 'PDF Studio Engineering Review',
    version: BUILD_INFO.friendlyVersion,
    build: BUILD_INFO.packageVersion,
    source: 'server-secrets',
    providers: {
      gemini: Boolean(String(process.env.GEMINI_API_KEY || '').trim()),
      openai: Boolean(String(process.env.OPENAI_API_KEY || '').trim())
    },
    googleDriveConfigured: Boolean(publicFirebaseConfig()),
    firebaseGoogleAuthConfigured: Boolean(publicFirebaseConfig())
  });
}

function publicConfig(res) {
  sendJson(res, 200, { firebase: publicFirebaseConfig() });
}

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname || '/');
  if (pathname === '/') pathname = '/index.html';
  let filePath = path.resolve(WWW_ROOT, `.${pathname}`);
  if (!filePath.startsWith(`${path.resolve(WWW_ROOT)}${path.sep}`) && filePath !== path.join(WWW_ROOT, 'index.html')) {
    return sendJson(res, 403, { error: { message: 'Forbidden' } });
  }
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = path.join(filePath, 'index.html');
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isSw = path.basename(filePath) === 'service-worker.js';
    const isBuildInfo = path.basename(filePath) === 'build-info.js' && path.basename(path.dirname(filePath)) === 'assets';
    const cache = ext === '.html' || ext === '.webmanifest' || isSw || isBuildInfo
      ? 'no-cache'
      : 'public, max-age=3600';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    };
    if (isSw) {
      headers['Service-Worker-Allowed'] = '/';
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    if (!path.extname(pathname)) {
      try {
        const data = await readFile(path.join(WWW_ROOT, 'index.html'));
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': data.length,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(data);
      } catch {}
    }
    sendJson(res, 404, { error: { message: 'Not found' } });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/api/config') return publicConfig(res);
    if (req.method === 'GET' && url.pathname === '/api/ai/status') return apiStatus(res);
    if (req.method === 'POST' && url.pathname === '/api/ai/gemini') return await proxyGemini(req, res);
    if (req.method === 'POST' && url.pathname === '/api/ai/openai') return await proxyOpenAI(req, res);
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: { message: 'Unknown API route' } });
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: { message: 'Method not allowed' } });
    return await serveStatic(req, res, url);
  } catch (err) {
    const status = Number(err?.status) || 500;
    console.error('Server request failed:', err?.message || err);
    sendJson(res, status, { error: { message: status >= 500 ? 'Server request failed.' : String(err?.message || 'Request failed') } });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`PDF Studio ${BUILD_INFO.friendlyVersion} (${BUILD_INFO.packageVersion}) listening on port ${PORT}`);
  console.log(`Hosted Gemini: ${process.env.GEMINI_API_KEY ? 'configured' : 'not configured'} · Hosted OpenAI: ${process.env.OPENAI_API_KEY ? 'configured' : 'not configured'}`);
});
