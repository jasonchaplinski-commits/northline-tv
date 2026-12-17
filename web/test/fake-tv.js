// A pretend Xtream TV service for testing (one live channel as HLS + TS, one movie with seeking, a guide).
const http = require('http');
const seg = Buffer.alloc(188 * 50, 0x47);
const movie = Buffer.alloc(200000, 7);
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.headers['user-agent'] !== 'NorthlineTV/1.0 (Android TV)') { res.writeHead(513); return res.end('no browsers'); }
  if (u.pathname === '/player_api.php') {
    const a = u.searchParams.get('action');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (!a) return res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 86400 * 300), active_cons: '0', max_connections: '2' }, server_info: {} }));
    if (a === 'get_live_categories') return res.end(JSON.stringify([{ category_id: '1', category_name: 'USA' }, { category_id: '2', category_name: 'USA Sports' }]));
    if (a === 'get_live_streams') return res.end(JSON.stringify([{ num: 1, name: 'US: Test News', stream_id: 11, stream_icon: '', epg_channel_id: 'news.us', category_id: '1' }, { num: 2, name: 'US: Test Sports', stream_id: 12, stream_icon: '', epg_channel_id: 'sports.us', category_id: '2' }]));
    if (a === 'get_vod_categories' || a === 'get_series_categories') return res.end(JSON.stringify([{ category_id: '5', category_name: 'Movies' }]));
    if (a === 'get_vod_streams') return res.end(JSON.stringify([{ num: 1, name: 'Test Movie', stream_id: 501, container_extension: 'mp4', category_id: '5' }]));
    return res.end('[]');
  }
  if (u.pathname === '/xmltv.php') {
    const t = (d) => new Date(d).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
    const n = Date.now() - 600000;
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    return res.end(`<tv><programme start="${t(n)}" stop="${t(n + 3600e3)}" channel="news.us"><title>Evening News</title><desc>Headlines</desc></programme></tv>`);
  }
  if (/^\/live\/u\/p\/11\.m3u8$/.test(u.pathname)) { res.writeHead(302, { Location: '/hls/11/index.m3u8?token=abc' }); return res.end(); }
  if (u.pathname === '/hls/11/index.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg1.ts?token=abc\n#EXTINF:6,\nhttp://' + req.headers.host + '/hls/11/seg2.ts\n'); }
  if (u.pathname.startsWith('/hls/11/seg')) { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); return res.end(seg); }
  if (u.pathname === '/movie/u/p/501.mp4') {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (m) { const s = +m[1], e = m[2] ? +m[2] : movie.length - 1; res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${s}-${e}/${movie.length}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' }); return res.end(movie.subarray(s, e + 1)); }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': movie.length, 'Accept-Ranges': 'bytes' }); return res.end(movie);
  }
  res.writeHead(404); res.end();
}).listen(+process.env.FAKE_PORT || 9911, '127.0.0.1');
