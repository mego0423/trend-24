'use strict';
// مباريات اليوم — 365Scores (Arabic, Cairo timezone)
const https = require('https');

const COMPS = [
  { id: 552, name: 'الدوري المصري', watch: null },
  { id: 572, name: 'دوري أبطال أوروبا', watch: 'https://www.beinsports.com/ar-mena/كرة-القدم/دوري-أبطال-أوروبا' },
  { id: 7, name: 'الدوري الإنجليزي', watch: 'https://www.beinsports.com/ar-mena/كرة-القدم/الدوري-الإنجليزي-الممتاز' },
  { id: 11, name: 'الدوري الإسباني', watch: 'https://www.beinsports.com/ar-mena/كرة-القدم/la-liga' },
  { id: 17, name: 'الدوري الإيطالي', watch: null },
  { id: 25, name: 'الدوري الألماني', watch: null },
];
const BY_ID = new Map(COMPS.map((c) => [c.id, c]));
const TTL = 12 * 60 * 1000;
const LIVE_TTL = 25 * 1000;
let cache = { at: 0, data: null };
let liveAt = 0;

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Trend24/1.0)', accept: 'application/json' }, timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// yyyy-mm-dd for a given day offset, in Cairo time
function cairoDate(offset) {
  const now = new Date(Date.now() + (offset || 0) * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t) => (parts.find((p) => p.type === t) || {}).value;
  return g('year') + '-' + g('month') + '-' + g('day');
}
function cairoClock(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}
function cairoDayLabel(dateStr, offset) {
  const d = new Date(dateStr + 'T12:00:00+02:00');
  let wd = '';
  try { wd = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(d); } catch (e) { wd = dateStr; }
  return { label: offset === 0 ? 'النهاردة' : offset === 1 ? 'بكرة' : 'بعد بكرة', date: wd };
}

function scoreOf(c) { const v = Number(c && c.score); return Number.isFinite(v) && v >= 0 ? v : null; }

function normalize(game) {
  const comp = BY_ID.get(Number(game.competitionId));
  if (!comp) return null;
  const st = Number(game.statusGroup);
  const status = st === 3 ? 'live' : st === 4 ? 'ended' : st === 2 ? 'upcoming' : null;
  if (!status) return null;
  const home = game.homeCompetitor || {};
  const away = game.awayCompetitor || {};
  if (!home.name || !away.name) return null;
  return {
    id: game.id,
    comp: comp.name,
    compId: comp.id,
    watch: comp.watch || null,
    home: String(home.name).trim(),
    away: String(away.name).trim(),
    homeId: home.id || null,
    awayId: away.id || null,
    iso: game.startTime,
    kickoff: cairoClock(game.startTime),
    status,
    statusText: String(game.statusText || '').trim(),
    score: status === 'upcoming' ? null : { h: scoreOf(home), a: scoreOf(away) },
  };
}

async function fetchDay(dateStr) {
  const dd = dateStr.slice(8, 10) + '/' + dateStr.slice(5, 7) + '/' + dateStr.slice(0, 4); // 365Scores wants DD/MM/YYYY
  const url = 'https://webws.365scores.com/web/games/?langId=27&timezoneName=Africa/Cairo&userCountryId=1&appTypeId=5&sports=1&startDate=' + encodeURIComponent(dd) + '&endDate=' + encodeURIComponent(dd);
  const j = await get(url);
  const list = (j.games || []).map(normalize).filter(Boolean);
  const rank = { live: 0, upcoming: 1, ended: 2 };
  list.sort((a, b) => (rank[a.status] - rank[b.status]) || String(a.iso).localeCompare(String(b.iso)));
  return list;
}

// refresh only today's list, for live scores (short TTL)
async function loadLive(force) {
  if (!force && liveAt && Date.now() - liveAt < LIVE_TTL) return cache.data;
  const dateStr = cairoDate(0);
  let matches = [];
  try { matches = await fetchDay(dateStr); } catch (e) { matches = []; }
  matches = matches.filter((m) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(m.iso)) === dateStr; } catch (e) { return false; } });
  if (cache.data) {
    const day = (cache.data.days || []).find((d) => d.date === dateStr);
    if (day) day.matches = matches;
    cache.data.count = (cache.data.days || []).reduce((n, d) => n + d.matches.length, 0);
  }
  liveAt = Date.now();
  return cache.data;
}

const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function shiftDate(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00+02:00');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayLabelFor(dateStr) {
  const today = cairoDate(0);
  const diff = Math.round((new Date(dateStr + 'T12:00:00+02:00') - new Date(today + 'T12:00:00+02:00')) / 86400000);
  return diff === 0 ? 'النهاردة' : diff === 1 ? 'بكرة' : diff === -1 ? 'امبارح' : '';
}
function stripFor(dateStr) {
  const out = [];
  for (let n = -6; n <= 7; n++) {
    const d = shiftDate(dateStr, n);
    let dayName = '';
    try { dayName = new Intl.DateTimeFormat('ar-EG', { weekday: 'short', timeZone: 'Africa/Cairo' }).format(new Date(d + 'T12:00:00+02:00')); } catch (e) { dayName = ''; }
    out.push({ date: d, dayNum: String(Number(d.slice(8, 10))), dayName });
  }
  return out;
}
const dayCache = new Map();
async function loadDay(dateStr) {
  const hit = dayCache.get(dateStr);
  if (hit && Date.now() - hit.at < 3 * 60 * 1000) return hit.data;
  let matches = [];
  try { matches = await fetchDay(dateStr); } catch (e) { matches = []; }
  const dl = cairoDayLabel(dateStr, 0);
  const data = {
    days: [{ date: dateStr, label: dayLabelFor(dateStr), dateLabel: dl.date, matches }],
    strip: stripFor(dateStr),
    count: matches.length,
  };
  dayCache.set(dateStr, { at: Date.now(), data });
  return data;
}

async function load(force) {
  if (!force && cache.data && Date.now() - cache.at < TTL) return cache.data;
  const days = [];
  for (const offset of [0, 1]) {
    const dateStr = cairoDate(offset);
    let matches = [];
    try { matches = await fetchDay(dateStr); } catch (e) { matches = []; }
    // keep only games whose kickoff really falls on this Cairo day
    matches = matches.filter((m) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(m.iso)) === dateStr; } catch (e) { return false; } });
    const dl = cairoDayLabel(dateStr, offset);
    days.push({ date: dateStr, label: dl.label, dateLabel: dl.date, matches });
  }
  const data = { fetchedAt: Date.now(), days, strip: stripFor(days[0] ? days[0].date : cairoDate(0)), count: days.reduce((n, d) => n + d.matches.length, 0) };
  cache = { at: Date.now(), data };
  return data;
}

module.exports = { load, loadLive, loadDay, stripFor, cairoDate, COMPS };
