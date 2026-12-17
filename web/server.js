'use strict';
// Northline TV for iPhone and any web browser.
// Runs at home (on a NAS) and does two jobs:
//  1. serves the Northline page (the same one the Windows/Mac app uses), and
//  2. passes requests between that page and your TV service. Browsers, Safari above all, can't talk to IPTV servers
//     directly: the servers don't allow web pages, and they send video over plain http.
// It keeps nothing: no logins, no channels, no video are stored. Anyone opening it signs in with their own service.

const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const { Readable } = require('stream');
const guide = require('./guide');

const PORT = +process.env.PORT || 8880;
const KEY = String(process.env.ACCESS_KEY || '').trim();          // the private link's key (?k=…); required
const TV_UA = 'NorthlineTV/1.0 (Android TV)';
const ROOT = path.join(__dirname, 'app');
const MODS = path.join(__dirname, 'node_modules');
const VERSION = require('./package.json').version;
const TEST_LOCAL = process.env.NORTHLINE_TEST_ALLOW_LOCAL === '1'; // only for testing on one computer

if (KEY.length < 8) {
  console.error('Set ACCESS_KEY to a private word of 8+ letters and numbers. It goes in the link you share, so only people with the link can use this.');
  process.exit(1);
}

// ---------- safety: only public internet addresses, never this house's own network ----------
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
const okHosts = new Map(); // host → time it was checked
async function checkTarget(u) {
  let url;
  try { url = new URL(u); } catch (_) { throw Object.assign(new Error('bad address'), { code: 400 }); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw Object.assign(new Error('bad address'), { code: 400 });
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const seen = okHosts.get(host);
  if (seen && Date.now() - seen < 10 * 60e3) return url;
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((x) => x.address);
  if (!ips.length || (!TEST_LOCAL && ips.some(privateIp))) throw Object.assign(new Error('not allowed'), { code: 403 });
  okHosts.set(host, Date.now());
  return url;
}

// Talk to TV services the way the Fire Stick app does (some turn away anything that looks like a browser).
async function tvFetch(u, opts = {}) {
  let url = await checkTarget(u);
  const headers = Object.assign({ 'User-Agent': opts.ua || TV_UA, Accept: '*/*' }, opts.headers || {});
  // follow redirects ourselves, checking each hop
  for (let hop = 0; hop < 6; hop++) {
    const r = await fetch(url, { headers, redirect: 'manual', signal: opts.signal });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      try { await r.body?.cancel(); } catch (_) {}
      url = await checkTarget(new URL(r.headers.get('location'), url).toString());
      continue;
    }
    Object.defineProperty(r, 'finalUrl', { value: url.toString() });
    return r;
  }
  throw Object.assign(new Error('too many redirects'), { code: 502 });
}

// ---------- helpers ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}
function readJson(req, max = 2e6) {
  return new Promise((ok, bad) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > max) { bad(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } });
    req.on('error', bad);
  });
}
const relayUrl = (target) => '/x?k=' + encodeURIComponent(KEY) + '&u=' + encodeURIComponent(target);

// an HLS playlist's addresses point at the TV service: send them through here too
function rewritePlaylist(text, base) {
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => 'URI="' + relayUrl(new URL(u, base).toString()) + '"');
    return relayUrl(new URL(t, base).toString());
  }).join('\n');
}

// ---------- the relay: /x?u=<address> ----------
async function relay(req, res, target) {
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;          // seeking in movies
  let r;
  try { r = await tvFetch(target, { headers, signal: ac.signal }); } catch (e) {
    if (ac.signal.aborted) return;
    return send(res, e.code || 502, e.code === 403 ? 'That address is not allowed.' : 'Could not reach the TV service.');
  }
  const type = r.headers.get('content-type') || '';
  const isList = /mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(new URL(r.finalUrl).pathname);
  if (isList && r.ok) {
    const text = await r.text();
    return send(res, 200, rewritePlaylist(text, r.finalUrl), 'application/vnd.apple.mpegurl');
  }
  const out = { 'Content-Type': type || 'application/octet-stream', 'Cache-Control': 'no-store' };
  for (const h of ['content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) { const v = r.headers.get(h); if (v) out[h] = v; }
  res.writeHead(r.status, out);
  if (!r.body || req.method === 'HEAD') return res.end();
  Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
}

// ---------- the guide (the page asks; this downloads and reads it, like the Windows app) ----------
const guideCache = new Map();
const checkedFetch = (u, o) => tvFetch(u, { headers: (o && o.headers) || {}, ua: o && o.headers && o.headers['User-Agent'] });
async function guideApi(q) {
  const key = String(q.base).toLowerCase() + '|' + q.user + '|' + (q.ids ? q.ids.length + ':' + String(q.ids[0] || '') : 'all');
  const c = guideCache.get(key);
  if (c && !q.force && Date.now() - c.at < 4 * 3600e3) return c.data;
  const data = await guide.download(checkedFetch, q.base, q.user, q.pass, q.ids, { ua: TV_UA });
  guideCache.set(key, { at: Date.now(), data });
  while (guideCache.size > 6) guideCache.delete(guideCache.keys().next().value); // keep memory small
  return data;
}
const backupCache = new Map();
async function backupApi(q) {
  const key = q.url + '|' + q.keys.length + ':' + (q.keys[0] || '');
  const c = backupCache.get(key);
  if (c && !q.force && Date.now() - c.at < 6 * 3600e3) return c.data;
  const data = await guide.downloadByName(checkedFetch, q.url, q.keys, { ua: 'Mozilla/5.0 NorthlineTV' });
  backupCache.clear();
  backupCache.set(key, { at: Date.now(), data });
  return data;
}

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://local');
  const p = decodeURIComponent(u.pathname);
  try {
    if (p === '/health') return send(res, 200, 'ok');
    // everything else needs the private key (from the shared link, kept by the page)
    if (p === '/x' || p.startsWith('/api/')) {
      if (u.searchParams.get('k') !== KEY && req.headers['x-northline-key'] !== KEY) return send(res, 401, 'This link needs its private key.');
      if (p === '/x') return relay(req, res, u.searchParams.get('u') || '');
      if (req.method !== 'POST') return send(res, 405, 'POST only');
      const q = await readJson(req);
      if (p === '/api/guide') return send(res, 200, JSON.stringify(await guideApi(q)), 'application/json');
      if (p === '/api/backupGuide') return send(res, 200, JSON.stringify(await backupApi(q)), 'application/json');
      return send(res, 404, 'Not found');
    }
    if (p === '/' || p === '/index.html') { res.writeHead(302, { Location: '/app/' + (u.search || '') }); return res.end(); }
    if (p === '/version') return send(res, 200, VERSION);
    if (p.startsWith('/app/')) {
      const rel = p.slice(5);
      const f = path.normalize(path.join(ROOT, !rel || rel.endsWith('/') ? rel + 'index.html' : rel));
      if (!f.startsWith(ROOT + path.sep)) return send(res, 403, 'No');
      return serveFile(res, f);
    }
    if (p === '/node_modules/hls.js/dist/hls.min.js' || p === '/node_modules/mpegts.js/dist/mpegts.js') return serveFile(res, path.join(MODS, p.slice('/node_modules/'.length)));
    return send(res, 404, 'Not found');
  } catch (e) {
    if (!res.headersSent) send(res, e.code || 500, 'Something went wrong: ' + (e.message || e));
    else res.destroy();
  }
});
server.requestTimeout = 0;       // live streams run for hours
server.headersTimeout = 30000;
server.listen(PORT, () => console.log(`Northline web ${VERSION} on port ${PORT}`));
