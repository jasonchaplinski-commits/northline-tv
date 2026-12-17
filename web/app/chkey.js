// What a channel is, ignoring quality and country: "US: A&E Network FHD" → "us a&e" (and "a&e").
// The same rules as the Fire Stick app, so the laptop matches channels to guides the same way.
// Used by the window (app) and by the guide downloader (main.js), so it works as both.
(function (root) {
  'use strict';
  const countries = new Set(['us', 'usa', 'uk', 'gb', 'ca', 'can', 'au', 'aus', 'nz', 'ie', 'fr', 'de', 'es', 'it', 'mx', 'br', 'in', 'pk', 'ar', 'pt', 'nl', 'be', 'se', 'no', 'dk', 'fi', 'pl', 'tr', 'gr']);
  const quality = /\b(4k|uhd|2160p?|fhd|1080p?|full hd|hd|720p?|hq|sd|480p?|576p?|lq|hevc|h ?265|h ?264|raw|50 ?fps|60 ?fps|backup|alt|vip|multi ?audio)\b/g;
  const small = { 'ᴴ': 'h', 'ᴰ': 'd', 'ᵁ': 'u', 'ˢ': 's', 'ᶠ': 'f', 'ᴿ': 'r', 'ᴬ': 'a', 'ᵂ': 'w', 'ᵀ': 't' };

  function plain(name) {
    let out = '';
    for (const c of String(name || '').toLowerCase()) out += small[c] || (/[a-z0-9+&]/.test(c) ? c : ' ');
    return out.replace(/\s+/g, ' ').trim();
  }

  /** Event channels ("NFL 01: Bears at Lions", "PPV 03 |") carry the event in their name: the text after the label, or null. */
  function eventTitle(name) {
    name = String(name || '');
    const dsh = dashTitle(name); if (dsh) return dsh;
    const i = name.search(/[:|]/);
    if (i < 2 || i >= name.length - 2) return null;
    const label = name.slice(0, i).trim();
    if (!/\d/.test(label)) return null; // "US: A&E" is a normal channel
    if (name[i] === ':' && /\d/.test(name[i + 1] || '') && /\d/.test(name[i - 1] || '')) return null; // a time like 12:30
    const t = name.slice(i + 1).trim().replace(/^[|:\-–\s]+|[|:\-–\s]+$/g, '').trim();
    return !t || isNoEvent(t) ? null : t;
  }
  const noEvent = /\b(no\s*events?|off\s*air|no\s*live\s*events?|not\s*live|no\s*games?)\b/i;
  /** "NFL 04:" with nothing after it, or "PPV 02: NO EVENT": an event channel with nothing on. */
  function isNoEvent(name) { return noEvent.test(name) || /^[^:|]*\d[^:|]*[:|]\s*$/.test(String(name || '')); }

  function chKey(name) {
    if (eventTitle(name) !== null || isNoEvent(name)) return '';
    let n = plain(name), country = '';
    const first = n.split(' ')[0];
    if (countries.has(first) && n.includes(' ')) { country = first === 'usa' ? 'us' : first === 'gb' ? 'uk' : first === 'can' ? 'ca' : first === 'aus' ? 'au' : first; n = n.slice(first.length + 1); }
    n = n.replace(quality, ' ').replace(/\s+/g, ' ').trim();
    const last = n.split(' ').pop();
    if (!country && n.includes(' ') && countries.has(last)) { country = last === 'usa' ? 'us' : last; n = n.slice(0, -last.length - 1); }
    n = n.replace(/\s+(network|channel|tv network)$/, '');
    if (n.length < 2) return '';
    return country ? country + ' ' + n : n;
  }
  const bare = (k) => { const f = k.split(' ')[0]; return k.includes(' ') && countries.has(f) ? k.slice(f.length + 1) : null; };

  /** Every name a guide might use for this channel, best first: "us abc news", "abc news", "us abc news live", "abc news live". */
  function keysFor(name) {
    const k = chKey(name); if (!k) return [];
    const b = bare(k);
    const out = [k, b, k + ' live', b && b + ' live'].filter(Boolean);
    // "America Heroes" (ACW) is "American Heroes" in the guides
    for (const x of out.slice()) if (/\bamerica\b/.test(x)) out.push(x.replace(/\bamerica\b/, 'american'));
    return out;
  }
  /** Keys for a guide's own channel name; "A&E East" also counts as "A&E". */
  function guideKeys(displayName) {
    const k = chKey(displayName); if (!k) return [];
    const out = [k]; const b = bare(k); if (b) out.push(b);
    for (const x of out.slice()) { const y = x.replace(/\s+(east|eastern|e)$/, ''); if (y !== x && y.length >= 2) out.push(y); }
    return out;
  }

  // ---- 1.3.4: the real event name goes in the big guide box ----
  const LABEL = /^[A-Za-z][A-Za-z+&'. ]{1,24}\s?#?\d{1,3}$/;
  const EVENTISH = /\b(vs\.?|v\.?|at)\b|@|\b\d{1,2}(:\d{2})?\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b|\b(round|race|game|final|cup|grand prix|gp|ufc|fight|bowl|open|nationals|championship|series|match|qualifying|practice|main card|prelims)\b/i;
  const FILLER = /^\W*(waiting for (the )?(next )?event|(live|upcoming|next) events?|event( tba| tbd)?|events?|tba|tbd|to be announced|to be determined|coming (up )?soon|no events?( scheduled| today| now)?|no (program(me)?|programs?) ?(information|info)?|no information|no info|no data|not available|n\/?a|off ?air|stay tuned|(event|stream|broadcast) (starts?|starting|begins?|coming) soon|(starts?|starting) soon|live|offline|no (live )?stream|placeholder|\(?no title\)?)\W*$/i;
  /** "NHL 03 - Wild at Coyotes" -> "Wild at Coyotes" (league+number label, event-looking text only). */
  function dashTitle(name) {
    const m = /^(.{2,28}?)\s+[-–—]\s+(.+)$/.exec(String(name || '').trim());
    if (!m) return null;
    const label = m[1].trim(), rest = m[2].trim();
    if (/[:|]/.test(label) || !LABEL.test(label) || rest.length < 3 || !EVENTISH.test(rest) || noEvent.test(rest)) return null;
    return rest;
  }
  function eventish(name) {
    name = String(name || ''); const i = name.search(/[:|]/);
    const label = (i > 0 ? name.slice(0, i) : name).trim();
    if (LABEL.test(label)) return true;
    const m = /^(.{2,28}?)\s+[-–—]\s+/.exec(name.trim()); return !!(m && LABEL.test(m[1].trim()));
  }
  function isFiller(t, name) {
    const s = String(t || '').trim(); if (!s || FILLER.test(s)) return true;
    const n = String(name || '').trim(); if (s.toLowerCase() === n.toLowerCase()) return true;
    const i = n.search(/[:|]/); return i > 1 && s.toLowerCase() === n.slice(0, i).trim().toLowerCase();
  }
  /** First line / sentence of a description when it reads like an event name. */
  function fromDesc(d) {
    let s = String(d || '').trim(); const nl = s.search(/[\r\n]/); if (nl >= 0) s = s.slice(0, nl);
    const dot = /[.!?] /.exec(s.slice(12)); if (dot) s = s.slice(0, 12 + dot.index);
    s = s.trim();
    if (s.length < 4 || FILLER.test(s) || /^(event time read|event from the channel|no )/i.test(s)) return null;
    return s.length > 90 ? s.slice(0, 88).trim() + '…' : s;
  }
  /** On event channels, swaps filler titles ("Live Event", "Waiting for event") for the event from the name or the description. */
  function liftEvent(name, list) {
    if (!list || !list.length || !eventish(name)) return list;
    if (!list.some((e) => isFiller(e.title, name))) return list;
    const ev = eventTitle(name);
    return list.map((e) => { if (!isFiller(e.title, name)) return e; const t = ev || fromDesc(e.desc); return t ? Object.assign({}, e, { title: t, filler: true }) : e; });
  }
  /** True when every listing from now to 12 h ahead is filler. */
  function allFiller(name, list) {
    const now = Date.now(), soon = (list || []).filter((e) => e.stop > now && e.start < now + 12 * 3600e3);
    return soon.length > 0 && soon.every((e) => e.filler || isFiller(e.title, name));
  }

  const zones = { ET: 'America/New_York', EST: 'America/New_York', EDT: 'America/New_York', CT: 'America/Chicago', CST: 'America/Chicago', CDT: 'America/Chicago', MT: 'America/Denver', MST: 'America/Denver', MDT: 'America/Denver', PT: 'America/Los_Angeles', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles', UK: 'Europe/London', BST: 'Europe/London', GMT: 'UTC', UTC: 'UTC' };
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const monWord = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?(?![a-z])';
  /** Minutes a time zone is ahead of UTC at a moment. */
  function zoneOffset(ms, tz) {
    try {
      const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms))) p[x.type] = +x.value;
      return (Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(ms / 60000) * 60000) / 60000;
    } catch (_) { return -new Date(ms).getTimezoneOffset(); }
  }
  /** Start time written in an event channel's name ("… @ 5 Dec 03:00 PM ET", "Dec 7 1pm ET", "12/7 13:00"), as ms, or null. */
  function eventStart(text, now) {
    text = String(text || ''); now = now || Date.now();
    let h, m;
    const ap = /\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s*m\b/i.exec(text);
    if (ap) { if (+ap[1] > 12) return null; h = (+ap[1] % 12) + (/p/i.test(ap[3]) ? 12 : 0); m = +(ap[2] || 0); }
    else { const t = /(?<![\d/])([01]?\d|2[0-3]):([0-5]\d)(?![\d/])/.exec(text); if (!t) return null; h = +t[1]; m = +t[2]; }
    const z = /\b(ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|UK|BST|GMT|UTC)\b/.exec(text);
    // 1.3.5: no zone in the name means the service's zone (Eastern unless changed in Settings)
    let def = 'ET'; try { const v = localStorage.getItem('nameZone'); if (v !== null) def = v; } catch (_) {}
    const tz = z ? zones[z[1]] : (def ? zones[def] : null);
    const local = (ms) => tz ? zoneOffset(ms, tz) : -new Date(ms).getTimezoneOffset();
    // today's date where the event is
    const off0 = local(now); const d0 = new Date(now + off0 * 60000);
    let y = d0.getUTCFullYear(), mo = d0.getUTCMonth(), d = d0.getUTCDate(), dated = false;
    let r;
    if ((r = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + monWord, 'i').exec(text))) { d = +r[1]; mo = MON.indexOf(r[2].slice(0, 3).toLowerCase()); dated = true; }
    else if ((r = new RegExp('\\b' + monWord + '\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b', 'i').exec(text))) { mo = MON.indexOf(r[1].slice(0, 3).toLowerCase()); d = +r[2]; dated = true; }
    else if ((r = /\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/.exec(text)) && +r[1] >= 1 && +r[1] <= 12 && +r[2] >= 1 && +r[2] <= 31) { mo = +r[1] - 1; d = +r[2]; dated = true; }
    if (dated && mo > d0.getUTCMonth() + 6) y--; else if (dated && mo < d0.getUTCMonth() - 6) y++;
    const guess = Date.UTC(y, mo, d, h, m);
    let ms = guess - local(guess) * 60000;
    if (!dated) { if (ms < now - 12 * 3600e3) ms += 864e5; else if (ms > now + 12 * 3600e3) ms -= 864e5; }
    return ms;
  }

  /** "Panthers @ Vikings 4:25 PM" -> "Panthers @ Vikings" (null when there's no time at the end). */
  function stripTime(t) {
    const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?';
    const re = new RegExp('\\s*(?:[@|\\-–·,]\\s*)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?\\s*)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+' + MON + ',?\\s*|' + MON + '\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\s*)?(?:@\\s*)?(?:\\d{1,2}(?:[:.]\\d{2})?\\s*[AaPp]\\.?\\s*[Mm]\\.?|\\d{1,2}:\\d{2})(?:\\s*\\(?(?:ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|UK|BST|GMT|UTC)\\)?)?\\s*$');
    const m = re.exec(String(t || '')); if (!m || m.index < 3) return null;
    return String(t).slice(0, m.index).trim();
  }
  const api = { stripTime, chKey, keysFor, guideKeys, eventTitle, isNoEvent, plain, eventStart, liftEvent, allFiller, dashTitle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Names = api;
})(typeof window !== 'undefined' ? window : this);
