'use strict';
// Northline in a web browser (iPhone Safari and others), served by the Northline relay at home.
// The page is the same one the Windows/Mac app uses; this file stands in for the app's own window:
// it sends every request to your TV service through the relay, and asks the relay for the guide.
(function () {
  // the private key comes in the shared link (…/app/?k=XXXX) and is remembered on this phone
  let key = '';
  try {
    const q = new URLSearchParams(location.search);
    key = q.get('k') || localStorage.getItem('nl.webKey') || '';
    if (q.get('k')) localStorage.setItem('nl.webKey', key);
    // keep ?k= in the address: "Add to Home Screen" saves this address, and the Home Screen app has its own storage
    else if (key) history.replaceState(null, '', location.pathname + '?k=' + encodeURIComponent(key));
  } catch (_) {}
  window.NL_WEB = { key };

  const ME = location.origin;
  const DIRECT = /^https:\/\/([a-z0-9-]+\.)*(github\.com|githubusercontent\.com|api\.github\.com)(\/|$)/i;
  const viaRelay = (u) => {
    let abs;
    try { abs = new URL(u, location.href).toString(); } catch (_) { return u; }
    if (!/^https?:/i.test(abs) || abs.startsWith(ME) || DIRECT.test(abs)) return u;
    return ME + '/x?k=' + encodeURIComponent(key) + '&u=' + encodeURIComponent(abs);
  };
  window.NL_WEB.viaRelay = viaRelay;

  // fetch and XMLHttpRequest (the players use both)
  const f0 = window.fetch.bind(window);
  window.fetch = (input, init) => (typeof input === 'string' || input instanceof URL) ? f0(viaRelay(String(input)), init) : f0(input, init);
  const open0 = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) { return open0.call(this, m, viaRelay(String(u)), ...rest); };
  // <video src=…> for movies, shows and Safari's own HLS player
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { get: d.get, set(v) { d.set.call(this, v ? viaRelay(String(v)) : v); }, configurable: true });

  const post = (path, body) => f0(ME + path + '?k=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => { if (!r.ok) throw new Error('The guide answered ' + r.status); return r.json(); });

  window.northline = {
    version: 'web',
    platform: 'web',
    openLink: (url) => { if (/^https:\/\//.test(url)) window.open(url, '_blank', 'noopener'); },
    guide: (q) => post('/api/guide', q),
    backupGuide: (q) => post('/api/backupGuide', q),
    // no recording in the browser: rec.js says so
  };

  // iPhone/iPad: Safari plays HLS (.m3u8) itself; MPEG-TS needs a player Safari lacks
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.NL_WEB.ios = ios;
  if (ios) {
    try { if (localStorage.getItem('nl.format') == null) localStorage.setItem('nl.format', JSON.stringify('m3u8')); } catch (_) {}
    document.documentElement.classList.add('ios');
  }
  document.documentElement.classList.add('web');

  // iPhone full screen is the video's own (a page can't go full screen there)
  document.addEventListener('DOMContentLoaded', () => {
    const fs = document.getElementById('fsBtn'), v = document.getElementById('video');
    if (fs && v && !document.fullscreenEnabled && v.webkitEnterFullscreen) {
      fs.addEventListener('click', (e) => { e.stopImmediatePropagation(); e.preventDefault(); try { v.webkitEnterFullscreen(); } catch (_) {} }, true);
    }
    for (const id of ['search', 'vodSearch']) { const el = document.getElementById(id); if (el) el.placeholder = el.placeholder.replace(/\s*\(Ctrl\+F\)/, ''); }
    const pip = document.getElementById('pipBtn');
    if (pip && !document.pictureInPictureEnabled) pip.hidden = true;
  });

  if (!key) {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.innerHTML = '<div style="font:18px/1.5 system-ui;color:#f1f5fa;background:#0d1520;min-height:100vh;padding:40px 24px">' +
        '<h1 style="font-size:24px">Northline TV</h1><p>Open this with the full link you were sent. It has a private key at the end (…?k=…).</p></div>';
    });
  }
})();
