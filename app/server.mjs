// Hotronix API tester — local server, no dependencies.
//
//   node server.mjs
//
// Port 8787 (localhost only): the tester UI plus a proxy to iq.hotronix.com.
//   The API key is read from KEY_FILE on every request and added server-side,
//   so it never reaches the browser.
// Port 8788 (localhost only): serves ONLY the uploaded images under /files/.
//   This is the port to expose publicly (e.g. `ngrok http 8788`) so the
//   Hotronix cloud can download the image from the fileUrl you send it.

import http from 'node:http';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FILES_DIR = path.join(ROOT, 'files');
// Key file: $HOTRONIX_KEY_FILE, else hotronix-key.txt next to this script, else the original desktop path.
const LOCAL_KEY = path.join(ROOT, 'hotronix-key.txt');
const KEY_FILE =
  process.env.HOTRONIX_KEY_FILE ??
  (existsSync(LOCAL_KEY) ? LOCAL_KEY : path.join(homedir(), 'Documents', 'hotronix api.txt'));
const API_BASE = 'https://iq.hotronix.com/api/v2/';
const APP_PORT = Number(process.env.APP_PORT ?? 8787);
const FILES_PORT = Number(process.env.FILES_PORT ?? 8788);
const MAX_UPLOAD = 30 * 1024 * 1024;
// Public test repo the images are pushed to, so Hotronix can download them from
// raw.githubusercontent.com. Uses the GitHub CLI's login (`gh auth token`).
// Set GITHUB_REPO="" to switch this off.
const GITHUB_REPO = process.env.GITHUB_REPO ?? 'Illux889/hotronix-test-image';

async function publishToGitHub(name, body) {
  const { stdout } = await promisify(execFile)('gh', ['auth', 'token']);
  const token = stdout.trim();
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/contents/uploads/${name}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'hotronix-api-tester' },
    body: JSON.stringify({ message: `chore: upload ${name}`, content: body.toString('base64') }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`GitHub upload failed: HTTP ${r.status}`);
  const [owner, repo] = GITHUB_REPO.split('/');
  return `https://raw.githubusercontent.com/${owner}/${repo}/main/uploads/${encodeURIComponent(name)}`;
}

const TYPES = { '.bmp': 'image/bmp', '.png': 'image/png', '.jpg': 'image/jpeg' };

await mkdir(FILES_DIR, { recursive: true });

async function readKey() {
  try {
    const raw = (await readFile(KEY_FILE, 'utf8')).replace(/^\uFEFF/, '').trim();
    return raw.replace(/^Bearer\s+/i, '').split(/\r?\n/)[0].trim();
  } catch {
    return '';
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Only the documented endpoints may be proxied.
function allowedApiPath(p, method) {
  if (p === 'machines' && method === 'GET') return true;
  if (/^machines\/\d+\/run_command$/.test(p) && method === 'POST') return true;
  return false;
}

async function detectNgrok() {
  try {
    const r = await fetch('http://127.0.0.1:4040/api/tunnels', { signal: AbortSignal.timeout(800) });
    const data = await r.json();
    const t = (data.tunnels ?? []).find(
      (t) => t.public_url?.startsWith('https://') && String(t.config?.addr ?? '').endsWith(String(FILES_PORT)),
    );
    return t?.public_url ?? '';
  } catch {
    return '';
  }
}

const app = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${APP_PORT}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(await readFile(path.join(ROOT, 'index.html')));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/local/status') {
      const key = await readKey();
      json(res, 200, {
        keyConfigured: key.length > 0,
        keyFile: KEY_FILE,
        filesPort: FILES_PORT,
        publicBase: process.env.PUBLIC_BASE_URL ?? (await detectNgrok()),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/local/upload') {
      const ext = { 'image/bmp': '.bmp', 'image/png': '.png', 'image/jpeg': '.jpg' }[req.headers['content-type']];
      if (!ext) return json(res, 415, { error: 'Only image/bmp, image/png, image/jpeg' });
      const body = await readBody(req, MAX_UPLOAD);
      const base = (url.searchParams.get('name') ?? 'image').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'image';
      const name = `${base}-${randomBytes(6).toString('hex')}${ext}`;
      await writeFile(path.join(FILES_DIR, name), body);
      let publicUrl = '', publishError = '';
      if (GITHUB_REPO) {
        try { publicUrl = await publishToGitHub(name, body); } catch (e) { publishError = String(e.message ?? e); }
      }
      json(res, 200, { name, path: `/files/${name}`, bytes: body.length, publicUrl, publishError, repo: GITHUB_REPO });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/local/files') {
      const names = await readdir(FILES_DIR);
      const list = await Promise.all(
        names.filter((n) => TYPES[path.extname(n)]).map(async (n) => ({ name: n, bytes: (await stat(path.join(FILES_DIR, n))).size })),
      );
      json(res, 200, list);
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const apiPath = url.pathname.slice('/api/'.length);
      if (!allowedApiPath(apiPath, req.method)) return json(res, 404, { error: `Not an allowed endpoint: ${req.method} ${apiPath}` });
      const key = await readKey();
      if (!key) return json(res, 500, { error: `API key file is empty or missing: ${KEY_FILE}` });

      const body = req.method === 'POST' ? await readBody(req, 1024 * 1024) : undefined;
      const started = Date.now();
      // The Hotronix API returns a 500 on roughly every other call. Both commands
      // are safe to repeat (showing the same layout / setting the same calibration
      // twice changes nothing), so every call is retried on a 5xx.
      const attempts = 4;
      let upstream, text;
      for (let i = 1; i <= attempts; i++) {
        upstream = await fetch(API_BASE + apiPath, {
          method: req.method,
          headers: {
            Authorization: `Bearer ${key}`,
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body,
          signal: AbortSignal.timeout(30000),
        });
        text = await upstream.text();
        if (upstream.status < 500 || i === attempts) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'text/plain',
        'X-Upstream-Ms': String(Date.now() - started),
      });
      res.end(text);
      return;
    }

    json(res, 404, { error: 'Not found' });
  } catch (err) {
    json(res, 502, { error: String(err?.message ?? err) });
  }
});

// Public-facing file host: nothing but GET /files/<name>.
const files = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${FILES_PORT}`);
  const m = url.pathname.match(/^\/files\/([a-zA-Z0-9_-]+\.(bmp|png|jpg))$/);
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !m) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    const data = await readFile(path.join(FILES_DIR, m[1]));
    console.log(`[files] ${req.method} ${m[1]} from ${req.headers['user-agent'] ?? '?'}`);
    res.writeHead(200, { 'Content-Type': TYPES['.' + m[2]], 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

app.listen(APP_PORT, '127.0.0.1', () => console.log(`Tester UI:   http://localhost:${APP_PORT}`));
files.listen(FILES_PORT, '127.0.0.1', () => console.log(`File host:   http://localhost:${FILES_PORT}/files/<name>  (expose with: ngrok http ${FILES_PORT})`));
