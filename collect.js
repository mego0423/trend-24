'use strict';
const { parseFeed, blocks, tag, attr } = require('./parse');
const fixtures = require('./fixtures');
const images = require('./images');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

// ---------- فك لينك جوجل نيوز ----------
// روابط news.google.com/rss/articles محتاجة تتحول لمقال الناشر الأصلي قبل التثبيت،
// مش تتنشر ملفوفة. الطريق الأول: فك الـbase64 وجوّاه اللينك الأصلي. لو فشل، طلب
// واحد بيتبع الريدايركت. لو الاتنين فشلوا العنصر بيتشال ومبيتنشرش بلينك ملفوف.
const metrics = require('./metrics');
const gnewsCache = new Map();
function b64url(seg) {
  const t = String(seg || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : '';
  try { return Buffer.from(t + pad, 'base64').toString('latin1'); } catch (e) { return ''; }
}
function embeddedUrl(seg) {
  const raw = b64url(seg);
  if (!raw) return '';
  const m = raw.match(/https?:\/\/[^\s"'<>\\\x00-\x1f]+/g) || [];
  for (const u of m) {
    if (!/news\.google\.com|googleusercontent\.com|gstatic\.com/i.test(u)) return u.replace(/[),.]+$/, '');
  }
  return '';
}
// ٢٨ ديسمبر: جوجل شالت data-n-au من صفحة المقال، والـbase64 مبقى جواه اللينك.
// الطريق اللي بيفضل شغال: التوقيع (data-n-a-sg) والتوقيت (data-n-a-ts) اللي في
// الصفحة، وبيهم طلب واحد لـbatchexecute بيرجع لينك الناشر الأصلي.
// اتقاس على ٥ لينكات من الفيد الحي: ٥/٥ رجعوا في ~١٥٠ مللي.
async function gnBatch(id, sg, ts) {
  const info = { url: '', code: 0, len: 0, head: '' };
  try {
    const inner = JSON.stringify(['garturlreq', [['X', 'X', ['X', 'X'], null, null, 1, 1, 'EG:ar', null, 1, null, null, null, null, null, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, Number(ts), sg]);
    const freq = JSON.stringify([[['Fbv4je', inner, null, 'generic']]]);
    const r = await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'user-agent': UA },
      body: 'f.req=' + encodeURIComponent(freq),
      signal: AbortSignal.timeout(5000),
    });
    info.code = r.status;
    const txt = await r.text();
    info.len = txt.length;
    info.head = txt.replace(/\s+/g, ' ').slice(0, 60);
    if (!r.ok) return info;
    const m = txt.match(/https?:\/\/(?!news\.google\.com)[^\\"\s]+/);
    if (m) info.url = m[0];
    return info;
  } catch (e) { info.head = 'err:' + String((e && e.message) || e).slice(0, 40); return info; }
}

async function unwrapGNews(link) {
  const s = String(link || '');
  if (!/news\.google\.com\/(rss\/)?articles\//i.test(s)) return /news\.google\.com/i.test(s) ? '' : s;
  if (gnewsCache.has(s)) return gnewsCache.get(s);
  let out = '';
  let dbg = 'pre';
  const seg = (s.match(/articles\/([^?#]+)/i) || [])[1] || '';
  out = embeddedUrl(seg);
  if (!out) {
    dbg = 'no-fetch';
    try {
      // الأول: خريطة الوايك
      const map = await loadGnMap();
      const raw = map[s] || map[seg] || '';
      const mapped = typeof raw === 'string' ? raw : String((raw && raw.u) || '');
      if (mapped) { out = mapped; metrics.bump('gnewsMapHit'); }
    } catch (e) { /* الخريطة مش متاحة: بنكمل للطلب المباشر */ }
    if (out) {
      gnewsCache.set(s, out);
      return out;
    }
    // ٣٠ ديسمبر (باندويث — مؤقت لحد ١ يناير): مفيش تنزيل لصفحة جوجل نيوز من هنا.
    // الفك بقى من الخريطة الدائمة اللي بيبنيها gnews-map؛ اللي مش في الخريطة بيتأجل.
    if (String(process.env.GNEWS_DIRECT || '0') !== '1') { gnewsCache.set(s, ''); noteWanted(s); return ''; }
    try {
      const res = await fetch(s, {
        redirect: 'follow',
        headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' },
        // ٢٨ ديسمبر: ٨ ثواني × عشرات العناصر كانت بتخلي الدورة ٥ دقايق. مهلة قصيرة
        // ومحاولة واحدة، والعنصر بيتشال زي ما هو لو مااتفكش.
        signal: AbortSignal.timeout(4000),
      });
      const fin = String(res.url || '');
      if (fin && !/news\.google\.com/i.test(fin)) out = fin;
      else {
        // ٢٨ ديسمبر: التوقيع بيقعد عند ~٦٣١ ألف حرف في صفحة المقال، وكان القطع عند
        // ٢٠٠ ألف بيقصّه قبل ما نوصله — وده اللي كان بيخلي الفك يفشل ١٠٠٪.
        const html = (await res.text()).slice(0, 800000);
        const sg = (html.match(/data-n-a-sg="([^"]+)"/) || [])[1] || '';
        const ts = (html.match(/data-n-a-ts="([^"]+)"/) || [])[1] || '';
        dbg = 'status=' + res.status + ' len=' + html.length + ' sg=' + (sg ? 1 : 0) + ' ts=' + (ts ? 1 : 0);
        if (sg && ts) {
          const got = await gnBatch(seg, sg, ts);
          if (got.url) { out = got.url; metrics.bump('gnewsBatchOk'); }
          else dbg += ' batch=code' + got.code + '/len' + got.len + '/' + got.head;
        }
        if (!out) {
          const m = html.match(/data-n-au="(https?:\/\/[^"]+)"/i) ||
            html.match(/https?:\/\/(?!news\.google\.com|www\.google\.com|googleusercontent\.com)[^"'\\ ]+/i);
          if (m) out = String(m[1] || m[0]).replace(/&amp;/g, '&');
        }
      }
    } catch (e) { out = ''; dbg = 'err:' + String((e && e.message) || e).slice(0, 40); }
    if (!out) console.warn('[collect] تفاصيل الفك: ' + dbg);
  }
  // مش أي حاجة مش جوجل نيوز تبقى مقال: صور جوجل ومحتواه مش لينك خبر
  if (out && /news\.google\.com|googleusercontent\.com|gstatic\.com|googleadservices/i.test(out)) out = '';
  gnewsCache.set(s, out);
  if (!out) {
    metrics.bump('gnewsUnwrapFail');
    metrics.bump('reason', 'gnfail:' + (typeof dbg === 'string' ? dbg : 'x'));
    noteWanted(s);
    console.warn('[collect] لينك جوجل نيوز اتأجل (مش اتحذف) — العنصر هيترجع الدورة الجاية: ' + s.slice(0, 90));
  }
  return out;
}

// ---------- خريطة فك لينكات جوجل نيوز (٢٨ ديسمبر) ----------
// جوجل بتحجب batchexecute من IP ريندر: ٧٧ محاولة، ٧٧ منهم 429.
// الحل: الوايك بتاعي بيفك اللينكات من IP تاني ويكتب gnews-map.json في ريبو
// الحالة، والمحرك بيقرا الخريطة الأول. اللي مش في الخريطة بيتأجل (مش بيتشال)
// وبيتكتب في gnews-wanted.json عشان الوايك يفكه.
const store = require('./store');
let gnMap = null;
let gnMapAt = 0;
const GN_MAP_TTL = 5 * 60 * 1000;
const gnWanted = new Set();
let gnWantedDirty = false;
let gnWantedSaving = null;

async function loadGnMap(force) {
  if (!force && gnMap && Date.now() - gnMapAt < GN_MAP_TTL) return gnMap;
  try {
    const f = await store.ghGetFile('gnews-map.json');
    const j = f && f.text ? JSON.parse(f.text) : {};
    gnMap = j && typeof j === 'object' && !Array.isArray(j) ? j : {};
    gnMapAt = Date.now();
    metrics.bump('reason', 'gnmap:ok:' + Object.keys(gnMap).length);
  } catch (e) {
    if (!gnMap) gnMap = {};
    metrics.bump('reason', 'gnmap:err:' + String((e && e.message) || e).slice(0, 40));
  }
  return gnMap;
}

async function flushWanted() {
  if (!gnWantedDirty || gnWantedSaving) return;
  if (!store.durable || !store.durable().configured) return;
  gnWantedDirty = false;
  const body = JSON.stringify([...gnWanted]);
  gnWantedSaving = store.ghPutFile('gnews-wanted.json', body, 'gnews wanted')
    .catch(() => { gnWantedDirty = true; })
    .finally(() => { gnWantedSaving = null; });
  return gnWantedSaving;
}

function noteWanted(link) {
  if (!link || gnWanted.has(link) || gnWanted.size > 250) return;
  gnWanted.add(link);
  gnWantedDirty = true;
  if (gnWanted.size % 10 === 0) flushWanted();
}

// ٣٠ ديسمبر: طلب مشروط. الباندويث بقى قيد حقيقي (٤.٧٩ من ٥ جيجا)، وأغلب المصادر
// ما بتتغيرش بين دورة ودورة. بنبعت If-None-Match / If-Modified-Since، ولو رد ٣٠٤
// بنستخدم آخر نسخة عندنا — الرد ساعتها كيلوبايت بدل عشرات الكيلوبايت.
const httpCache = new Map(); // url -> { etag, lastMod, text, at }
const HTTP_CACHE_MAX = 300;
async function fetchText(url, opts = {}) {
  const timeout = opts.timeout || 9000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const hit = httpCache.get(url);
  const headers = Object.assign({ 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' }, opts.headers || {});
  if (hit && hit.etag) headers['if-none-match'] = hit.etag;
  if (hit && hit.lastMod) headers['if-modified-since'] = hit.lastMod;
  try {
    const res = await fetch(url, {
      headers,
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (res.status === 304 && hit) { metrics.bump('http304'); return hit.text; }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    httpCache.set(url, {
      etag: String(res.headers.get('etag') || ''),
      lastMod: String(res.headers.get('last-modified') || ''),
      text,
      at: Date.now(),
    });
    if (httpCache.size > HTTP_CACHE_MAX) {
      const first = httpCache.keys().next().value;
      if (first) httpCache.delete(first);
    }
    return text;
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

// ---------- المقال المرجعي لكل ترند ----------
// كل صف ترند بيتنسب لمقال واحد بعينه: اسم المصدر ولينكه والتفسير كله من نفس المقال،
// مش اسم من خبر ولينك من خبر تاني. الأولوية لمقال مش لينك تحويل من جوجل نيوز.
function isGoogleLink(url) {
  return /^https?:\/\/(news\.google\.com|news\.googleusercontent\.com|www\.google\.com)\//i.test(String(url || ''));
}
function hostOf(url) {
  try { return String(new URL(url).hostname || '').replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}
// الاسم لازم يطابق دومين اللينك: لو الاسم نفسه اسم موقع مش بتاع اللينك، بنكتب الدومين الصح
function nameForSource(src, url) {
  const host = hostOf(url);
  const n = String(src || '').trim();
  if (!host) return n || 'خبر';
  if (!n) return host;
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(n)) {
    const nh = n.replace(/^www\./i, '').toLowerCase();
    if (nh === host || host.endsWith('.' + nh) || nh.endsWith('.' + host)) return n;
    return host;
  }
  // اسم لاتيني من كلمة واحدة (زي SussexWorld أو Elbotola) لازم يبان في دومين اللينك،
  // وإلا يبقى اسم موقع تاني غير اللي اللينك رايح له
  if (/^[A-Za-z][A-Za-z0-9-]{2,}$/.test(n)) {
    const flat = n.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (flat && host.replace(/[^a-z0-9]/g, '').includes(flat)) return n;
    return host;
  }
  return n;
}
// كلمة من عنوان الترند موجودة في عنوان المقال؟ (٢٣ ديسمبر)
// ده تفضيل في الاختيار، مش شرط: لو مفيش مقال مطابق بنرجع للترتيب القديم بالظبط،
// فمفيش صف بيتشال ومفيش طلب شبكة زيادة.
const TREND_STOP = new Set(['اليوم', 'النهاردة', 'برنامج', 'مباراة', 'ضد', 'في', 'من', 'على', 'عن', 'مع', 'الى', 'إلى', 'كأس', 'دوري', 'خبر', 'أخبار', 'بعد', 'قبل', 'حول', 'بين', 'الذي', 'التي', 'هذا', 'هذه']);
function trendNorm(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\u0600-\u06FF0-9A-Za-z\u00C0-\u024F\s]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
function trendWordIn(articleTitle, trendTitle) {
  const tw = String(trendTitle || '').split(/[\s،.,:;؟!()"'«»\-–]+/).map(trendNorm).filter((w) => w.length >= 3 && !TREND_STOP.has(w));
  if (!tw.length) return false;
  const at = trendNorm(articleTitle);
  return tw.some((w) => at.includes(w));
}

// حقول الصف اللي بتتنسب للمقال: اللينك والاسم بيتحسبوا مرة واحدة من نفس المقال
function trendAnchorFields(news, title) {
  const anchor = anchorOfNews(news, title);
  const source = anchor ? nameForSource(anchor.source, anchor.url) : '';
  return {
    url: (anchor && anchor.url) || 'https://www.google.com/search?q=' + encodeURIComponent(String(title || '')),
    source,
    anchor: anchor ? { title: anchor.title, url: anchor.url, source } : null,
  };
}
// قسم مصر عربي: أي ترند جوجل بيلزق له مقال مش عربي (بولندي، برتغالي، إنجليزي…)
// بيتشال من الترند، ولو مبقى له ولا مقال عربي الترند نفسه بيتشال من القسم
// بدل ما يتنشر بمصدر أجنبي أو بعنوان مش عربي.
function arabicOnlyTrend(it) {
  const news = (it && it.news) || [];
  // ٢٤ ديسمبر: ترند بدون أي خبر كان بيعدي زي ما هو، فظهر في مصر عنوان روسي
  // («погода завтра») بلينك بحث جوجل ومصدر فاضي. القاعدة: مفيش أنكور عربي
  // ومفيش مصدر = مايتنشرش، حتى لو مفيش أخبار أصلًا.
  if (!news.length) {
    const arTitle = /[\u0600-\u06FF]/.test(String(it.title || ''));
    return arTitle && String(it.source || '').trim() ? it : null;
  }
  const ar = news.filter((n) => /[\u0600-\u06FF]/.test(String((n && n.title) || '')));
  if (!ar.length) return null;
  // مصدر متثبت من الأول ما بيتغيرش: بنختار نفس المصدر لو لسه موجود في الأخبار العربية.
  // ٢٣ ديسمبر: بس لو عنوانه فيه كلمة من الترند. لو مش فيه وواحد تاني فيه،
  // بناخد المطابق — الصف بيفضل زي ما هو، اللي بيتغير هو المقال اللي بيتنسب له.
  const keep = String(it.source || '').trim();
  const same = keep ? ar.find((n) => String((n && n.source) || '').trim() === keep) : null;
  const matching = ar.filter((n) => trendWordIn(n && n.title, it.title));
  const matchPick = matching.find((n) => !isGoogleLink(n.url)) || matching[0] || null;
  const chosen = (same && trendWordIn(same.title, it.title)) ? same : (matchPick || same);
  const fields = chosen
    ? { url: chosen.url, source: chosen.source, anchor: { title: chosen.title, url: chosen.url, source: chosen.source } }
    : trendAnchorFields(ar, it.title);
  return Object.assign({}, it, {
    news: ar.slice(0, 3),
    url: fields.url,
    source: fields.source,
    anchor: fields.anchor,
  });
}

function anchorOfNews(news, trendTitle) {
  const list = (news || []).filter((n) => n && n.title && n.url);
  if (!list.length) return null;
  const notGoogle = list.filter((n) => !isGoogleLink(n.url));
  const pool = notGoogle.length ? notGoogle : list;
  const pick = (arr) => arr.find((n) => n.source) || arr[0] || null;
  // تفضيل مقال عنوانه فيه كلمة من الترند؛ مفيش مطابق = الترتيب القديم زي ما هو
  if (trendTitle) {
    const matching = pool.filter((n) => trendWordIn(n.title, trendTitle));
    if (matching.length) return pick(matching);
  }
  return pick(pool);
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
    // صورة الفيد من جوجل بتيجي من كاش جوجل: هي صورة الخبر نفسها بس متخزنة عندهم.
    // قرار ٢٢ ديسمبر: مش الاختيار الأول — بنجرب og:image بتاع الصحيفة الأول،
    // وصورة الفيد بتتحط بديل بس لو ملقيناش حاجة، وبعد فحص المقاس (feedFallback).
    const feedImage = tag(b, 'ht:picture') || '';
    const image = '';
    const fields = trendAnchorFields(news, title);
    return {
      rank: i + 1,
      title,
      traffic: parseTraffic(trafficLabel),
      trafficLabel: trafficLabel || '',
      image,
      feedImage,
      imageSource: tag(b, 'ht:picture_source'),
      url: fields.url,
      source: fields.source,
      anchor: fields.anchor,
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
  const items = parseFeed(xml).slice(0, 14);
  const out = [];
  for (const it of items) {
    let link = it.link;
    if (/news\.google\.com/i.test(link)) {
      link = await unwrapGNews(link);
      if (!link) continue; // مفيش نشر بلينك ملفوف
    }
    out.push({
      title: it.title,
      url: link,
      source: it.source && it.source.length < 40 ? it.source : source.name,
      publishedAt: it.publishedAt,
      image: it.image && /^https?:/.test(it.image) ? it.image : '',
      summary: excerpt(it.summary, it.title),
    });
  }
  return out;
}

// ويكيبيديا بترفض الطلبات الكتير من نفس الـ IP (429)، فبنبعت UA واضح، طلب واحد في المرة، وبإعادة محاولة
const UA_WIKI = 'Trend24Bot/1.0 (https://trend24news.vercel.app; contact: admin@trend24news.vercel.app)';
let wikiChain = Promise.resolve();
let wiki429 = 0;
function wikiQueue(fn) {
  const run = wikiChain.then(fn, fn);
  wikiChain = run.then(() => new Promise((r) => setTimeout(r, 180)), () => new Promise((r) => setTimeout(r, 180)));
  return run;
}
async function fetchWiki(url, timeout) {
  return wikiQueue(async () => {
    let lastErr = new Error('wiki failed');
    for (let i = 0; i < 3; i++) {
      try {
        const res = await fetch(url, {
          headers: { 'user-agent': UA_WIKI, 'accept-language': 'ar,en;q=0.8' },
          signal: AbortSignal.timeout(timeout || 8000),
        });
        if (res.status === 429 || res.status === 503) {
          wiki429++;
          lastErr = new Error('HTTP ' + res.status);
          await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
          continue;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        wiki429 = 0;
        return await res.text();
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 500 * (i + 1)));
      }
    }
    throw lastErr;
  });
}

// ---------- Wikipedia top read ----------
function ymd(d) { return d.getUTCFullYear() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0'); }

let lastWiki = []; // آخر قايمة شغالة، عشان الودجت ميفضاش لو ويكيبيديا رفضت الطلب
async function wikiTop() {
  const days = [];
  for (let i = 1; i <= 2; i++) days.push(new Date(Date.now() - i * 86400000));
  const results = await Promise.allSettled(days.map((d) =>
    cached('wiki:' + ymd(d), 6 * 60 * 60 * 1000, () =>
      fetchWiki('https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ar.wikipedia/all-access/' + ymd(d), 8000)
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
  if (out.length) {
    lastWiki = out;
    return out;
  }
  console.log('[wiki] pageviews empty, reusing last good list (' + lastWiki.length + ')');
  return lastWiki;
}

// صورة المقال من ويكيبيديا: REST summary الأول، وبعدها Action API (pageimages)
async function wikiThumbOne(title) {
  const slug = encodeURIComponent(title.replace(/ /g, '_'));
  let err1 = '';
  try {
    const j = JSON.parse(await fetchWiki('https://ar.wikipedia.org/api/rest_v1/page/summary/' + slug, 7000));
    const thumb = (j.thumbnail && j.thumbnail.source) || '';
    if (thumb) return { img: upsize(thumb), extract: (j.extract || '').slice(0, 140) };
    const orig = (j.originalimage && j.originalimage.source) || '';
    if (orig) {
      const file = decodeURIComponent(String(orig).split('/').pop() || '').split('?')[0];
      const small = file ? 'https://ar.wikipedia.org/wiki/Special:FilePath/' + encodeURIComponent(file) + '?width=220' : orig;
      return { img: small, extract: (j.extract || '').slice(0, 140) };
    }
  } catch (e) { err1 = 'rest:' + (e && e.message ? e.message : e); }
  try {
    const j = JSON.parse(await fetchWiki('https://ar.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=200&titles=' + encodeURIComponent(title), 7000));
    const pages = (j.query && j.query.pages) || [];
    for (const pg of pages) {
      if (pg && pg.thumbnail && pg.thumbnail.source) return { img: upsize(pg.thumbnail.source), extract: '' };
    }
    if (!err1) err1 = 'no-thumb';
  } catch (e) { err1 = (err1 ? err1 + ' ' : '') + 'api:' + (e && e.message ? e.message : e); }
  if (err1) console.log('[wiki] ' + title + ' -> ' + err1);
  return { img: '', extract: '' };
}

// بنرفع حجم الصورة شوية لو جاية صغيرة
function upsize(u) {
  return String(u).replace(/\/(\d{2,3})px-/, (m, n) => '/' + (Number(n) < 200 ? '200' : n) + 'px-');
}

async function wikiThumbs(items) {
  return Promise.all(items.map(async (it) => {
    try {
      const got = await cached('wikithumb2:' + it.title, 12 * 60 * 60 * 1000, () => wikiThumbOne(it.title));
      return Object.assign({}, it, { image: got.img || '', extract: got.extract || '' });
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


// ---------- ترند السوشيال: إكس (تويتر) في مصر ----------
function decodeEnt(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } })
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function tweetCount(label) {
  const m = String(label || '').replace(/,/g, '').match(/([\d.]+)\s*([KM]?)/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = (m[2] || '').toUpperCase();
  return Math.round(n * (u === 'K' ? 1000 : u === 'M' ? 1000000 : 1));
}

// ترندات إكس في مصر — المصدر مجاني وبيرجع أسماء الترندات بعدد التغريدات
async function xTrendsEgypt() {
  const html = await cached('xtrends:EG', 5 * 60 * 1000, () =>
    fetchText('https://getdaytrends.com/egypt/', { timeout: 12000 }));
  const out = [];
  const seen = new Set();
  const re = /<th scope="row" class="pos">(\d+)<\/th>\s*<td class="main">([\s\S]*?)<\/td>/g;
  let m;
  while ((m = re.exec(html)) && out.length < 12) {
    const cell = m[2];
    const a = cell.match(/<a[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const name = decodeEnt(a[1].replace(/<[^>]*>/g, ''));
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const vol = cell.match(/([\d.,]+\s*[KM]?)\s*tweets/i);
    out.push({
      rank: out.length + 1,
      name,
      tweets: vol ? tweetCount(vol[1]) : 0,
      tweetsLabel: vol ? vol[1].replace(/\s+/g, '') : '',
    });
  }
  return out;
}

// هيدلاينز عربية عن الترند نفسه (مادة للملخص، مش نسخ)
async function trendContext(name) {
  const q = String(name || '').replace(/^#/, '').trim();
  if (!q) return [];
  const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent('"' + q + '"') + '&hl=ar&gl=EG&ceid=EG:ar';
  try {
    const xml = await cached('trendnews:' + q, 45 * 60 * 1000, () => fetchText(url, { timeout: 8000 }));
    // تطبيع بسيط للحروف اللي بتتكتب بأكتر من شكل (ة/ه، أ/ا/إ، ى/ي) عشان الهاشتاج
    // يلاقي المقال اللي بيتكلم عنه بنفس الكلمة، مش شرط بنفس الرسمة بالظبط
    const normAr = (t) => String(t || '').replace(/[ةه]/g, 'ه').replace(/[أإآا]/g, 'ا').replace(/[ىي]/g, 'ي').replace(/[\u064B-\u065F\u0670]/g, '');
    const words = q.split(/\s+/).filter((w) => w.length > 2).map(normAr);
    const cands = parseFeed(xml)
      .filter((n) => words.length && words.some((w) => normAr(n.title).includes(w)))
      .slice(0, 3);
    const out = [];
    for (const n of cands) {
      let u = n.link;
      // ٢٤ ديسمبر: ترند إكس كان بيتنشر بلينك جوجل نيوز ملفوف (٨.٨٪ من صفحات ٢٣).
      // بنفك اللف هنا؛ ولو مااتفكش بنسيب المقال ده ونشوف غيره.
      if (/news\.google\.com/i.test(u)) {
        u = await unwrapGNews(u);
        if (!u) continue;
      }
      out.push({ title: n.title, url: u, source: n.source || 'خبر' });
    }
    return out;
  } catch (e) {
    return [];
  }
}


// ---------- فيسبوك: أكتر بوستات صفحة ترند ٢٤ تفاعل ----------
// بيقرا من Graph API الرسمي بصلاحية الصفحة (FB_PAGE_TOKEN). لو التوكن مش موجود، القسم بيختفي.
async function fbGraph(path, token) {
  const url = 'https://graph.facebook.com/' + path +
    (path.indexOf('?') >= 0 ? '&' : '?') + 'access_token=' + encodeURIComponent(token);
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  const txt = await res.text();
  let j = null;
  try { j = JSON.parse(txt); } catch (e) { j = null; }
  if (!res.ok || (j && j.error)) {
    const m = (j && j.error && (j.error.message || j.error.type)) || ('HTTP ' + res.status);
    throw new Error(String(m).slice(0, 90));
  }
  return j || {};
}

async function fbTopPosts() {
  const token = process.env.FB_PAGE_TOKEN;
  if (!token) return [];
  // التوكن ممكن يكون بتاع يوزر: بنجيب منه توكن الصفحة الأول، ولو مش يوزر توكن بنكمّل بيه زي ما هو
  let pageToken = token;
  let pageName = '';
  let pagesN = -1; // -1 يعني إن me/accounts نفسه رجع خطأ
  try {
    const acc = await fbGraph('me/accounts?fields=id,name,access_token&limit=25', token);
    const pages = (acc && acc.data) || [];
    pagesN = pages.length;
    if (pages.length) {
      const pick = pages.find((p) => /trend\s*[- ]?24|ترند\s*[- ]?٢٤|ترند\s*[- ]?24/i.test(String(p.name || ''))) || pages[0];
      if (pick && pick.access_token) { pageToken = pick.access_token; pageName = String(pick.name || ''); }
    }
  } catch (e) {
    pageName = 'page-token';
  }
  const fields = 'message,story,created_time,permalink_url,full_picture,shares,' +
    'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)';
  const j = await fbGraph('me/posts?fields=' + encodeURIComponent(fields) + '&limit=25', pageToken);
  const raw = (j && j.data) || [];
  const posts = raw.map((p) => {
    const message = String(p.message || p.story || '').replace(/\s+/g, ' ').trim();
    const reactions = (p.reactions && p.reactions.summary && p.reactions.summary.total_count) || 0;
    const comments = (p.comments && p.comments.summary && p.comments.summary.total_count) || 0;
    const shares = (p.shares && p.shares.count) || 0;
    const id = String(p.id || '');
    const url = p.permalink_url || (id ? 'https://www.facebook.com/' + id.split('_').pop() : '');
    return {
      message,
      url,
      image: p.full_picture || '',
      publishedAt: Date.parse(p.created_time) || 0,
      reactions, comments, shares,
      engagement: reactions + comments + shares,
    };
  }).filter((p) => p.message && p.url);
  posts.sort((a, b) => b.engagement - a.engagement);
  console.log('[facebook] as=' + (pageName || 'page-token') + ' pages=' + pagesN + ' raw=' + raw.length + ' kept=' + posts.length +
    (raw[0] ? ' keys=' + Object.keys(raw[0]).join(',') : ' payload=' + JSON.stringify(j).slice(0, 220)));
  return posts.slice(0, 6);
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

  // مصر بس: بنشيل أي ترند مصري مالوش ولا مقال عربي
  const egyptAr = egypt.map(arabicOnlyTrend).filter(Boolean);
  if (egyptAr.length !== egypt.length) {
    console.log('[trends] مصر: اتشال ' + (egypt.length - egyptAr.length) + ' ترند بمصدر مش عربي');
  }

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

  // ترند السوشيال: إكس في مصر + هيدلاينز عن كل ترند
  const xList = await timed('ترند إكس مصر', xTrendsEgypt, []);
  const xTop = xList.slice(0, 10);
  const xCtx = await Promise.all(xTop.map((t) => trendContext(t.name)));
  // ترند السوشيال: الهاشتاج هو المُحرّض، والمصدر لازم يكون مقال عربي حقيقي عنه.
  // من غير مقال عربي مفيش كارت خالص: مفيش سطر جاهز ولا صفحة بمصدر إكس.
  const social = xTop.map((t, i) => {
    const news = (xCtx[i] || []).filter((n) => /[\u0600-\u06FF]/.test(String((n && n.title) || '')));
    if (!news.length) return null;
    const q = t.name.replace(/^#/, '');
    const fields = trendAnchorFields(news, t.name);
    return {
      rank: t.rank,
      title: t.name,
      url: fields.url,
      source: fields.source,
      anchor: fields.anchor,
      xUrl: 'https://x.com/search?q=' + encodeURIComponent(q) + '&src=trend_click&f=live',
      publishedAt: Date.now(),
      image: '',
      news: news.slice(0, 3),
      tweets: t.tweets,
      tweetsLabel: t.tweetsLabel,
      summary: news.map((n) => n.title).join(' · '),
      body: news.map((n) => n.title + ' — ' + n.source).join('. '),
      skipSummary: false,
    };
  }).filter(Boolean);

  // فيسبوك: بوستات صفحتنا مرتبة بالتفاعل الحقيقي من الـ API
  const fbRaw = await timed('فيسبوك (صفحتنا)', fbTopPosts, []);
  // المصدر ده داخلي (بوستات صفحتنا) — مش بنوريه للزوار في حالة المصادر غير لما يبقى فيه بوستات فعلًا
  const fbHealth = health.find((h) => h.name === 'فيسبوك (صفحتنا)');
  if (fbHealth) fbHealth.internal = true;
  const facebook = fbRaw.map((p, i) => {
    const title = p.message.length > 95 ? p.message.slice(0, 95).replace(/\s+\S*$/, '') + '…' : p.message;
    const label = p.engagement
      ? p.engagement + ' تفاعل (' + p.reactions + ' رد، ' + p.comments + ' كومنت، ' + p.shares + ' شير)'
      : '';
    return {
      rank: i + 1,
      title,
      url: p.url,
      source: 'فيسبوك — صفحة ترند ٢٤',
      publishedAt: p.publishedAt,
      image: p.image,
      reactions: p.reactions,
      comments: p.comments,
      shares: p.shares,
      engagement: p.engagement,
      engagementLabel: label,
      summary: p.message.slice(0, 300),
      skipSummary: true,
      template: p.message.slice(0, 420) + (label ? ' — ' + label + ' على صفحة ترند ٢٤ على فيسبوك.' : ''),
    };
  });

  // صور صفوف الترند: كل ترند بيجيب صورة من الخبر اللي بيتكلم عنه
  await timed('صور الترند', async () => {
    const rows = [].concat(
      egyptAr,
      social,
      facebook,
      arabLists.reduce((a, c) => a.concat(c.trends.slice(0, 3)), []),
      worldLists.reduce((a, c) => a.concat(c.trends.slice(0, 3)), []),
    );
    // الأول: صورة الصحيفة نفسها. البديل (صورة الفيد) بيتحط بعد كده للّي فشل بس.
    const job = images.fill(rows, { limit: 44, concurrency: 3, space: 400 })
      .then((n) => images.feedFallback(rows).then(() => new Array(n).fill(1)));
    const cap = new Promise((r) => setTimeout(() => r([]), 18000));
    return Promise.race([job, cap]);
  }, 0);

  // ٢٨ ديسمبر: قياس بس — بنطبع أبطأ المصادر والمراحل في الدورة عشان نعرف الـ٣٠٠ ثانية
  // رايحة فين. مفيش تغيير في السلوك.
  try {
    const slow = health.slice().sort((a, b) => b.ms - a.ms).slice(0, 10);
    console.log('[timing] أبطأ ١٠: ' + slow.map((h) => h.name + '=' + h.ms + 'ms' + (h.ok ? '' : '(فشل)')).join(' | '));
  } catch (e) {}

  return {
    updatedAt: Date.now(),
    egypt: egyptAr,
    arab: arabLists.filter((c) => c.trends.length),
    world: worldLists.filter((c) => c.trends.length),
    news: deduped.slice(0, 24),
    worldNews: worldNewsLists.flat().sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)).slice(0, 8),
    wiki: wikiWithImages,
    games: { top: steam, news: gameNews.slice(0, 18) },
    social,
    facebook,
    fixtures: fx,
    health,
  };
}

module.exports = { unwrapGNews, collect, ARAB, WORLD, NEWS_SOURCES, __wikiTop: wikiTop, __wikiThumbs: wikiThumbs, __wikiThumbOne: wikiThumbOne, __anchorOfNews: anchorOfNews, __nameForSource: nameForSource, __trendAnchorFields: trendAnchorFields, __arabicOnlyTrend: arabicOnlyTrend, __trendWordIn: trendWordIn };
