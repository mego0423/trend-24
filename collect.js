'use strict';
const { parseFeed, blocks, tag, attr } = require('./parse');
const fixtures = require('./fixtures');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

async function fetchText(url, opts = {}) {
  const timeout = opts.timeout || 9000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: Object.assign({ 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' }, opts.headers || {}),
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  try {
    const data = await fn();
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    if (hit) return hit.data; // stale beats broken
    throw err;
  }
}

function parseTraffic(label) {
  if (!label) return 0;
  const s = String(label).replace(/[,\s]/g, '').toLowerCase();
  const m = s.match(/([\d.]+)\s*([km]?)\+?/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const mult = m[2] === 'k' ? 1000 : m[2] === 'm' ? 1000000 : 1;
  return Math.round(n * mult);
}

const ARAB = [
  { code: 'SA', name: 'السعودية' },
  { code: 'AE', name: 'الإمارات' },
  { code: 'KW', name: 'الكويت' },
  { code: 'QA', name: 'قطر' },
  { code: 'MA', name: 'المغرب' },
  { code: 'DZ', name: 'الجزائر' },
  { code: 'TN', name: 'تونس' },
  { code: 'JO', name: 'الأردن' },
  { code: 'LB', name: 'لبنان' },
  { code: 'IQ', name: 'العراق' },
];
const WORLD = [
  { code: 'US', name: 'أمريكا' },
  { code: 'GB', name: 'بريطانيا' },
];

const NEWS_SOURCES = [
  { name: 'الجزيرة', url: 'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9' },
  { name: 'BBC عربي', url: 'https://feeds.bbci.co.uk/arabic/rss.xml' },
  { name: 'CNN عربي', url: 'https://arabic.cnn.com/api/v1/rss/rss.xml' },
  { name: 'جوجل نيوز', url: 'https://news.google.com/rss?hl=ar&gl=EG&ceid=EG:ar' },
  { name: 'اليوم السابع', url: 'https://www.youm7.com/rss/SectionRss?SectionID=65' },
];
const WORLD_NEWS = [
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
];
const GAME_SOURCES = [
  { name: 'تروجيمنج', url: 'https://true-gaming.net/home/feed/' },
  { name: 'VGA4A', url: 'https://vga4a.com/feed/' },
  { name: 'عرب هاردوير', url: 'https://arabhardware.net/feed/' },
  { name: 'PC Gamer', url: 'https://www.pcgamer.com/rss/' },
  { name: 'Eurogamer', url: 'https://www.eurogamer.net/feed' },
];

function excerpt(text, title) {
  let t = String(text || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (title && t.startsWith(title.slice(0, 20))) t = t.slice(title.length).trim();
  if (t.length < 35) return '';
  if (t.length > 150) {
    t = t.slice(0, 150);
    const cut = t.lastIndexOf(' ');
    if (cut > 90) t = t.slice(0, cut);
    t += '…';
  }
  return t;
}

// ---------- Google Trends ----------
async function googleTrends(code, name) {
  let xml = '';
  for (let attempt = 0; attempt < 2 && !xml; attempt++) {
    try {
      xml = await cached('gt:' + code, 8 * 60 * 1000, () => fetchText('https://trends.google.com/trending/rss?geo=' + code));
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  const items = blocks(xml, 'item').map((b, i) => {
    const title = tag(b, 'title');
    const trafficLabel = tag(b, 'ht:approx_traffic');
    const news = blocks(b, 'ht:news_item').map((n) => ({
      title: tag(n, 'ht:news_item_title'),
      url: tag(n, 'ht:news_item_url'),
      source: tag(n, 'ht:news_item_source'),
    })).filter((n) => n.title && n.url);
    const image = tag(b, 'ht:picture') || (news[0] && '') || '';
    return {
      rank: i + 1,
      title,
      traffic: parseTraffic(trafficLabel),
      trafficLabel: trafficLabel || '',
      image,
      imageSource: tag(b, 'ht:picture_source'),
      url: (news[0] && news[0].url) || 'https://www.google.com/search?q=' + encodeURIComponent(title),
      news: news.slice(0, 3),
      country: code,
      countryName: name,
      publishedAt: Date.parse(tag(b, 'pubDate')) || 0,
    };
  }).filter((it) => it.title);
  return items;
}

// ---------- News ----------
async function newsFrom(source) {
  const xml = await cached('news:' + source.url, 6 * 60 * 1000, () => fetchText(source.url));
  return parseFeed(xml).slice(0, 14).map((it) => ({
    title: it.title,
    url: it.link,
    source: it.source && it.source.length < 40 ? it.source : source.name,
    publishedAt: it.publishedAt,
    image: it.image && /^https?:/.test(it.image) ? it.image : '',
    summary: excerpt(it.summary, it.title),
  }));
}

// ---------- Wikipedia top read ----------
function ymd(d) { return d.getUTCFullYear() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0'); }

async function wikiTop() {
  const days = [];
  for (let i = 1; i <= 2; i++) days.push(new Date(Date.now() - i * 86400000));
  const results = await Promise.allSettled(days.map((d) =>
    cached('wiki:' + ymd(d), 6 * 60 * 60 * 1000, () =>
      fetchText('https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ar.wikipedia/all-access/' + ymd(d), { timeout: 8000 })
        .then((t) => JSON.parse(t)))));
  const seen = new Set();
  const out = [];
  const skip = /^(الصفحة الرئيس|الرئيسية|Main Page|Special:|خاص:|ويكيبيديا:|Wikipedia:)/i;
  const badNs = /^(تصنيف|ملف|نقاش|مستخدم|قالب|بوابة|مساعدة|خاص|ويكيبيديا|Category|File|Talk|User|Template|Portal|Help|Special|Wikipedia)\s*:/;
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    const arts = (r.value.items && r.value.items[0] && r.value.items[0].articles) || [];
    for (const a of arts) {
      if (/^(meta|commons|www|ar)\./.test(a.article)) continue;
      let raw = a.article;
      try { raw = decodeURIComponent(raw); } catch {}
      const title = raw.replace(/_/g, ' ');
      if (skip.test(title) || badNs.test(title) || title.includes(':')) continue;
      if (seen.has(title)) continue;
      seen.add(title);
      out.push({ title, views: a.views, url: 'https://ar.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')) });
      if (out.length >= 12) break;
    }
    if (out.length >= 12) break;
  }
  return out;
}

async function wikiThumbs(items) {
  return Promise.all(items.map(async (it) => {
    try {
      const raw = await cached('wikithumb:' + it.title, 12 * 60 * 60 * 1000, () =>
        fetchText('https://ar.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(it.title.replace(/ /g, '_')), { timeout: 6000 }));
      const j = JSON.parse(raw);
      const img = (j.thumbnail && j.thumbnail.source) || '';
      return Object.assign({}, it, { image: img, extract: (j.extract || '').slice(0, 140) });
    } catch {
      return Object.assign({}, it, { image: '', extract: '' });
    }
  }));
}

// ---------- Steam: أكتر الألعاب لعبًا دلوقت ----------
async function steamTop() {
  const raw = await cached('steam:top', 10 * 60 * 1000, () =>
    fetchText('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/', { timeout: 9000 }));
  const j = JSON.parse(raw);
  const ranks = ((j.response && j.response.ranks) || []).slice(0, 28);
  const details = await Promise.all(ranks.map((r) =>
    cached('steam:app:' + r.appid, 24 * 60 * 60 * 1000, () =>
      fetchText('https://store.steampowered.com/api/appdetails?appids=' + r.appid + '&filters=basic', { timeout: 8000 })
        .then((t) => JSON.parse(t))
        .then((d) => (d[r.appid] && d[r.appid].data) || null)
        .catch(() => null))));
  const NOT_GAMES = /wallpaper engine|steam ?vr|soundpad|lossless scaling/i;
  const out = [];
  ranks.forEach((r, i) => {
    const info = details[i];
    if (!info || info.type !== 'game' || !info.name) return;
    if (NOT_GAMES.test(info.name)) return;
    out.push({
      rank: out.length + 1,
      title: info.name,
      players: r.peak_in_game || 0,
      image: info.header_image || '',
      url: 'https://store.steampowered.com/app/' + r.appid,
      source: 'ستيم',
    });
  });
  out.sort((a, b) => b.players - a.players);
  return out.slice(0, 20).map((g, i) => Object.assign({}, g, { rank: i + 1 }));
}

// ---------- main ----------
async function collect() {
  const health = [];
  const timed = async (name, fn, fallback) => {
    const t0 = Date.now();
    try {
      const v = await fn();
      health.push({ name, ok: true, ms: Date.now() - t0, count: Array.isArray(v) ? v.length : 0 });
      return v;
    } catch (err) {
      health.push({ name, ok: false, ms: Date.now() - t0, count: 0, error: String(err.message || err).slice(0, 80) });
      return fallback;
    }
  };

  const [egypt, arabLists, worldLists, newsLists, worldNewsLists, wiki, steam, gameNewsLists, fx] = await Promise.all([
    timed('ترند جوجل مصر', () => googleTrends('EG', 'مصر'), []),
    Promise.all(ARAB.map((c) => timed('ترند ' + c.name, () => googleTrends(c.code, c.name), []).then((t) => ({ code: c.code, name: c.name, trends: t })))),
    Promise.all(WORLD.map((c) => timed('ترند ' + c.name, () => googleTrends(c.code, c.name), []).then((t) => ({ code: c.code, name: c.name, trends: t })))),
    Promise.all(NEWS_SOURCES.map((s) => timed('أخبار ' + s.name, () => newsFrom(s), []))),
    Promise.all(WORLD_NEWS.map((s) => timed('أخبار ' + s.name, () => newsFrom(s), []))),
    timed('ويكيبيديا', wikiTop, []),
    timed('ستيم', steamTop, []),
    Promise.all(GAME_SOURCES.map((s) => timed('ألعاب ' + s.name, () => newsFrom(s), []))),
    timed('مباريات', () => fixtures.load(), { days: [], count: 0 }),
  ]);

  // مصادر المستخدم من لوحة التحكم
  let customNews = [];
  try {
    const cfg = require('./store').load();
    const custom = (cfg.sources || []).filter((x) => x && x.url);
    if (custom.length) {
      const got = await Promise.all(custom.map((c) => timed('مصدر ' + c.name, () => newsFrom({ name: c.name, url: c.url }), [])));
      customNews = got.flat();
    }
  } catch (e) { customNews = []; }

  const news = customNews.concat(newsLists.flat())
    .filter((n) => n.title && n.url)
    .sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  const deduped = [];
  const seen = new Set();
  for (const n of news) {
    const k = n.title.replace(/\s+/g, ' ').slice(0, 60);
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(n);
  }

  const wikiWithImages = await timed('صور ويكيبيديا', () => wikiThumbs(wiki), wiki.map((w) => Object.assign({ image: '' }, w)));

  const gameNews = gameNewsLists.flat()
    .filter((n) => n.title && n.url)
    .sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));

  return {
    updatedAt: Date.now(),
    egypt,
    arab: arabLists.filter((c) => c.trends.length),
    world: worldLists.filter((c) => c.trends.length),
    news: deduped.slice(0, 24),
    worldNews: worldNewsLists.flat().sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)).slice(0, 8),
    wiki: wikiWithImages,
    games: { top: steam, news: gameNews.slice(0, 18) },
    fixtures: fx,
    health,
  };
}

module.exports = { collect, ARAB, WORLD, NEWS_SOURCES };
