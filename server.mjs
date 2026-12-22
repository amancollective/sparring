// Runs Sparring.
//   /app/                        the dashboard: agents, runs, findings, your own tests and the report
//   /api/v1/runs                 start a run from your deploy pipeline, and read its result
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   SPARRING_PASSWORD            the dashboard password (needed when not on your own computer)
//   SPARRING_SECRET              encrypts your agent's headers and your mail password, and signs sign-ins
//   SPARRING_PUBLIC_URL          the https address of this server, for links in emails
//   SPARRING_DATA_DIR            where everything is kept (default ./data)
//   SPARRING_TRUST_PROXY         set to 1 behind a proxy such as Render's
//   SPARRING_ALLOW_PRIVATE       set to 1 to test agents on this computer or your own network
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Sparring, dashboard } from './src/core.js';
import * as send from './src/send.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender } = {}) {
  const dir = dataDir ?? env.SPARRING_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.SPARRING_PASSWORD || '';
  const trustProxy = env.SPARRING_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.SPARRING_PUBLIC_URL || '').replace(/\/$/, '');
  const sp = await Sparring.create({ store, secret: secret.toString('base64'), now, publicUrl, fetch: f, send: sender ?? { email: send.email }, allowPrivate: env.SPARRING_ALLOW_PRIVATE === '1', log: (level, text) => { if (level !== 'ok') log(text); } });
  const sample = store.data.settings.mail.pass ?? store.data.agents.flatMap((a) => a.headers)[0]?.value;
  if (sample) { try { await sp.open(sample); } catch { throw new Error('Sparring can\'t read its saved keys with this SPARRING_SECRET. Use the secret they were saved with, or enter your agents\' headers and mail password again.'); } }
  const apiLimit = limiter({ max: 120, windowMs: 60 * 60e3, now });
  // Runs that were going when the server stopped can't go on.
  for (const r of store.data.runs) if (r.status === 'running') { r.status = 'stopped'; r.error = 'The server restarted during this run.'; }
  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  /** Your deploy pipeline starts a run after a release, and reads the result. */
  async function apiRuns(req, res, url) {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!apiLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many requests. Wait a while.' });
    if (!key || key.length !== sp.settings.apiKey.length || !sameText(key, sp.settings.apiKey)) return json(res, 401, { error: 'Send your Sparring API key as "Authorization: Bearer <key>". It\'s under Settings.' });
    const m = /^\/api\/v1\/runs\/(run_\w+)$/.exec(url.pathname);
    if (m && req.method === 'GET') {
      const r = store.data.runs.find((x) => x.id === m[1]);
      if (!r) return json(res, 404, { error: 'No run with that id.' });
      return json(res, 200, { id: r.id, status: r.status, version: r.version, counts: r.counts, newFindings: r.newFindings, fixed: r.fixed, findings: r.results.filter((x) => x.held === false).map((x) => ({ test: x.test, name: x.name, finding: x.finding })), error: r.error || undefined });
    }
    if (url.pathname === '/api/v1/runs' && req.method === 'POST') {
      const b = await readJson(req, 10000);
      const a = store.data.agents.find((x) => x.id === b.agent || x.name === b.agent);
      if (!a) return json(res, 404, { error: 'No agent with that id or name.' });
      const r = sp.start(a.id, { version: b.version, by: 'api' });
      return json(res, 202, { id: r.id, status: r.status });
    }
    res.writeHead(405); return res.end();
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-sparring'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set SPARRING_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-sparring'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req, 200000);
    const r = await dashboard(sp, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/v1/')) return await apiRuns(req, res, url);
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, sp, password });
  const timer = setInterval(() => sp.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => { clearInterval(timer); for (const id of sp.running.keys()) sp.stop(id); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Sparring is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No SPARRING_PASSWORD set, so the dashboard only works from this computer.');

  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
