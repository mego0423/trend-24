'use strict';
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { collect } = require('./collect');
const { renderPage, renderPrivacy, renderAbout, renderTerms, renderContact, renderArticle, renderArticleMissing, prepare, matchesSection } = require('./render');
const summary = require('./summary');
const { loginPage, dashboard } = require('./admin');
const store = require('./store');

const PORT = process.env.PORT || 3000;
const REFRESH_MIN = Number(process.env.REFRESH_MINUTES || 10);
const state = { data: null, at: 0, error: null, refreshing: false };
const imgcheck = require('./imgcheck');
const metrics = require('./metrics');
const fs = require('fs');
const pathMod = require('path');
// اخر نسخة سليمة من السايت ماب، محفوظة على القرص عشان تفضل بعد أي restart
const SM_FILE = pathMod.join(store.DIR, 'sitemap-last.xml');
let smLast = '';
let smPutAt = 0;
async function smRestore() {
  try {
    const f = await store.ghGetFile('sitemap-last.xml');
    if (f && f.text && f.text.length > 200) { smLast = f.text; console.log('[sitemap] restored last copy'); }
  } catch (e) { console.warn('[sitemap] restore: ' + e.message); }
}
function smPersist(xml) {
  try { fs.mkdirSync(store.DIR, { recursive: true }); fs.writeFileSync(SM_FILE, xml); } catch {}
  if (Date.now() - smPutAt < 10 * 60 * 1000) return;
  smPutAt = Date.now();
  store.ghPutFile('sitemap-last.xml', xml, 'sitemap ' + new Date().toISOString()).catch(() => {});
}
// اخر نسخة سليمة من الـfeed، بنفس فكرة السايت ماب: القارئ مايشوفش feed فاضي وقت الrestart
const FEED_FILE = pathMod.join(store.DIR, 'feed-last.json');
let feedLast = '';
let feedPutAt = 0;
async function feedRestore() {
  try {
    const f = await store.ghGetFile('feed-last.json');
    if (f && f.text && f.text.length > 200) { feedLast = f.text; console.log('[feed] restored last copy'); }
  } catch (e) { console.warn('[feed] restore: ' + e.message); }
}
function feedPersist(json) {
  try { fs.mkdirSync(store.DIR, { recursive: true }); fs.writeFileSync(FEED_FILE, json); } catch {}
  if (Date.now() - feedPutAt < 10 * 60 * 1000) return;
  feedPutAt = Date.now();
  store.ghPutFile('feed-last.json', json, 'feed ' + new Date().toISOString()).catch(() => {});
}
const images = require('./images');

// كاش فحص الصور: بنقراه من ريبو الحالة قبل أول دورة، فالصفحة تبقى جاهزة بسرعة بعد أي restart
let lastCacheSave = 0;
async function warmImageCache() {
  try {
    const f = await store.ghGetFile(imgcheck.CACHE_FILE);
    if (f && f.text) {
      const n = imgcheck.importCache(f.text);
      if (n) console.log('[gate] كاش الصور: ' + n + ' صورة من آخر مرة');
    }
  } catch (e) {
    console.error('[gate] كاش الصور مش اتقري:', String((e && e.message) || e));
  }
}

// بوابة النشر: تفسير أول، بعدين فحص الصورة، وبعد كده النشر
// الفحص السريع: بنتأكد من الصور الموجودة بس (بالكاش بتاع آخر مرة)، من غير ما نستنى جلب صور جديدة.
// كده الصفحة تبقى جاهزة في ثواني بعد أي restart، وجلب الصور الناقصة يكمّل في الخلفية
async function gateVerify(data) {
  try {
    const res = await imgcheck.verifyAll(data, { limit: 260, concurrency: 12 });
    imgcheck.countHeld(data);
    return res;
  } catch (e) {
    console.error('[gate] فشل فحص الصور:', String((e && e.message) || e));
    return { checked: 0, ok: 0, bad: 0 };
  }
}

// جلب صور للعناصر الناقصة + إعادة فحصها (بيشتغل في الخلفية بعد ما الصفحة تظهر)
async function gateFill(data, need) {
  try {
    if (!need || !need.length) return;
    const t0 = Date.now();
    const BATCH_MS = 240000; // أقصى وقت للجلب في الدورة الواحدة
    let got = 0;
    let batch = need;
    while (batch.length && Date.now() - t0 < BATCH_MS) {
      const take = batch.slice(0, 60);
      batch = batch.slice(60);
      got += await images.fill(take, { limit: 60, concurrency: 6 });
      for (const it of take) {
        if (!it.image) continue;
        const v = await imgcheck.verify(it.image);
        const soft = !v.ok && v.soft === true;
        it.imgOk = !!v.ok || soft;
        it.imgSoft = soft;
        it.imgReason = v.reason || '';
        if (it.imgOk) { metrics.bump('imgOk'); }
        else {
          it.imgBad = it.image; it.image = '';
          it.imgTries = (it.imgTries || 0) + 1;
          metrics.bump('imgBad');
          metrics.bump('reason', v.reason || 'unknown');
        }
      }
      // اللي لسه من غير صورة بعد ما جربنا كل حاجة: بيتسجل سببه بدل ما يفضل مجهول
      for (const it of take) {
        if (it.image || it.imgOk === true) continue;
        it.imgReason = it.imgReason || 'no-image-found';
        it.imgTries = (it.imgTries || 0) + 1;
        metrics.bump('imgNoFind');
      }
      imgcheck.countHeld(data);
    }
    if (got) console.log('[gate] صور جديدة: ' + got + ' | باقي: ' + batch.length);
    if (Date.now() - lastCacheSave > 20 * 60 * 1000) {
      lastCacheSave = Date.now();
      store.ghPutFile(imgcheck.CACHE_FILE, imgcheck.exportCache(), 'imgcache ' + new Date().toISOString())
        .then(() => console.log('[gate] كاش الصور اتحفظ'))
        .catch((e) => console.error('[gate] كاش الصور مش اتحفظ:', String((e && e.message) || e)));
    }
  } catch (e) {
    console.error('[gate] فشل جلب الصور:', String((e && e.message) || e));
  }
}

function needsImage(data) {
  const pri = (it) => (it.__sec === 'news' ? 0 : it.__sec === 'games' || it.__sec === 'worldnews' ? 1 : 2);
  // كل العناصر الناقصة، مش أول 80 بس: العنصر اللي برّه الـ80 كان بيستنى دورة كاملة
  // وعدّاد "مستني صورة" كان بيكبر من غير ما حد يحاول يجيب له صورة
  return imgcheck.itemsOf(data)
    .filter((it) => !it.image && !(it.imgReason === 'no-image-found' && (it.imgTries || 0) >= 3))
    .sort((a, b) => pri(a) - pri(b));
}

async function refresh() {
  if (state.refreshing) return;
  state.refreshing = true;
  const t0 = Date.now();
  try {
    const data = await collect();
    await gateVerify(data);
    // العناصر اللي محتاجة صورة بنجيبها بعد ما الصفحة تظهر، مش قبلها
    const pending = needsImage(data);
    // بنحتفظ بالصفوف الأصلية: decorate بيستبدل المصفوفة بالعناصر الجاهزة بس،
    // فلو استدعيناه تاني بعد جلب الصور محتاجين الأصل عشان العناصر اللي بقت جاهزة ترجع
    const raw = {
      news: data.news, worldNews: data.worldNews, gameNews: data.gameNews,
      social: data.social, facebook: data.facebook,
      gamesNews: data.games && data.games.news,
    };
    summary.decorate(data);
    summary.decorateTrends(data);
    data.updatedAt = Date.now();
    state.data = data;
    state.at = Date.now();
    state.error = null;
    if (pending.length) {
      gateFill(data, pending)
        .then(() => {
          // بعد ما صور جديدة توصل: بنعيد ترتيب الصفحة عشان العناصر اللي بقت جاهزة تظهر
          data.news = raw.news;
          data.worldNews = raw.worldNews;
          data.gameNews = raw.gameNews;
          data.social = raw.social;
          data.facebook = raw.facebook;
          if (data.games && raw.gamesNews) data.games.news = raw.gamesNews;
          summary.decorate(data);
          summary.decorateTrends(data);
          data.updatedAt = Date.now();
          state.data = data;
          console.log('[gate] الصفحة اتحدّثت بعد جلب الصور');
        })
        .catch(() => {});
    }
    const bad = data.health.filter((h) => !h.ok).map((h) => h.name);
    console.log('[refresh] ok in ' + (Date.now() - t0) + 'ms | egypt=' + data.egypt.length +
      ' arab=' + data.arab.length + ' news=' + data.news.length + ' wiki=' + data.wiki.length +
      (bad.length ? ' | failed: ' + bad.join(', ') : ''));
  } catch (err) {
    state.error = String(err.message || err);
    console.error('[refresh] failed:', state.error);
  } finally {
    state.refreshing = false;
  }
}

const LOADING = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="google-site-verification" content="5ghWhs7B9iRHkwOiJdjdFO1eC7kbwzvZ-7CM693ANTc" /><title>ترند ٢٤</title>
<link rel="canonical" href="https://trend24news.vercel.app/" />
<meta http-equiv="refresh" content="2">
<style>body{background:#fff;color:#111;font-family:Tahoma,sans-serif;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;text-align:center}
h1{font-size:24px;margin:0 0 8px}b{color:#d32f2f}p{color:#555;font-size:14px;margin:6px 0}a{color:#d32f2f}</style>
</head><body><div><h1><b>ترند ٢٤</b> | Trend 24</h1>
<p>بنجهّز الصفحة دلوقت، ثانية وهتلاقيها جاهزة.</p>
<p><a href="/">اضغط هنا لو الصفحة مفتحتش لوحدها</a></p></div></body></html>`;

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 200000) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseForm(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(body)) out[k] = v;
  return out;
}

function send(res, status, body, type, req, extraHeaders) {
  const buf = Buffer.from(body);
  const headers = Object.assign({
    'content-type': type + '; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  }, extraHeaders || {});
  if (!extraHeaders || !extraHeaders['cache-control']) headers['cache-control'] = 'no-store';
  const ae = String(req.headers['accept-encoding'] || '');
  if (buf.length > 1200 && /\bgzip\b/.test(ae)) {
    const gz = zlib.gzipSync(buf, { level: 6 });
    headers['content-encoding'] = 'gzip';
    headers['content-length'] = gz.length;
    res.writeHead(status, headers);
    return res.end(gz);
  }
  headers['content-length'] = buf.length;
  res.writeHead(status, headers);
  res.end(buf);
}

function redirect(res, to, headers) {
  res.writeHead(303, Object.assign({ location: to, 'cache-control': 'no-store' }, headers || {}));
  res.end();
}

// rate limit بسيط لدخول الأدمن
const attempts = new Map();
function tooMany(ip) {
  const a = attempts.get(ip);
  return a && a.until > Date.now() && a.count >= 6;
}
function noteFail(ip) {
  const a = attempts.get(ip) || { count: 0, until: 0 };
  a.count += 1;
  a.until = Date.now() + 10 * 60 * 1000;
  attempts.set(ip, a);
}
function clearFails(ip) { attempts.delete(ip); }

const COOKIE = 'ta_admin';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const ck = cookies(req);
  const authed = store.validSession(ck[COOKIE]);

  try {
    if (path === '/health') {
      const payload = {
        ok: true,
        ready: !!state.data,
        state: store.durable(),
        updatedAt: state.data ? state.data.updatedAt : null,
        ageSeconds: state.at ? Math.round((Date.now() - state.at) / 1000) : null,
        error: state.error,
        sources: state.data ? (state.data.health || []).filter((h) => !h.internal || (h.ok && h.count > 0)) : [],
      };
      payload.summary = {
        engine: summary.engineName(),
        done: summary.stats.done,
        failed: summary.stats.failed,
        queued: summary.stats.queued,
        paused: summary.stats.paused || '',
        alt: summary.stats.alt || 0,
        perCycle: summary.perCycle(),
        byEngine: summary.stats.byEngine || {},
        hasGroq: !!process.env.GROQ_API_KEY,
        groq: summary.groqBudget(),
        heldNoBody: summary.stats.heldNoBody || 0,
        thin: summary.stats.thin || 0,
        lastProvider: summary.lastProvider(),
        gaps: summary.gaps(),
        checks: summary.checks(),
        staleEdits: summary.staleEdits ? summary.staleEdits() : [],
        gate: {
          heldNoSummary: imgcheck.stats.heldNoSummary,
          heldNoImage: imgcheck.stats.heldNoImage,
          retrying: imgcheck.stats.retrying || 0,
          itemsOk: imgcheck.stats.itemsOk || 0,
          total: imgcheck.stats.total || 0,
          checked: imgcheck.stats.checked,
          ok: imgcheck.stats.ok,
          bad: imgcheck.stats.bad,
          reasons: imgcheck.stats.reasons || {},
          level: imgcheck.state().level,
          strictRounds: imgcheck.state().strictRounds,
        },
        geminiKeys: [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_2].filter(Boolean).length,
        day: metrics.snapshot(),
      };
      return send(res, 200, JSON.stringify(payload), 'application/json', req, { 'cache-control': 'no-store' });
    }

    if (path === '/api/feed') {
      if (!state.data) {
        // وقت الrestart: بنخدم اخر نسخة سليمة بدل feed فاضي
        let last = feedLast;
        if (!last) { try { last = fs.readFileSync(FEED_FILE, 'utf8'); } catch { last = ''; } }
        if (!last) { await feedRestore(); last = feedLast; }
        if (last) return send(res, 200, last, 'application/json', req, { 'cache-control': 'no-store' });
        return send(res, 200, JSON.stringify({
          ready: false, updatedAt: null, egypt: [], arab: [], world: [], news: [], worldNews: [],
          gameNews: [], social: [], facebook: [], wiki: [], gamesTop: [], fixtures: [], health: [],
        }), 'application/json', req, { 'cache-control': 'no-store' });
      }
      const d = prepare(state.data, store.load());
      d.updatedAt = state.data.updatedAt;
      const json = JSON.stringify(d);
      feedLast = json;
      feedPersist(json);
      return send(res, 200, json, 'application/json', req);
    }

    if (path.startsWith('/n/')) {
      const id = path.slice(3).replace(/\/+$/, '');
      const cfg = store.load();
      // بعد أي restart الأرشيف لسه بيتحمّل: بنستنى لحد ما يجهز بدل ما نرجّع 404
      // لصفحة كانت موجودة قبل ثانية. صفحة بطيئة أهون من صفحة ميتة.
      if (summary.archiveReady && !summary.archiveReady()) {
        try {
          await Promise.race([
            summary.loadArchive(),
            new Promise((r) => setTimeout(r, 20000)),
          ]);
        } catch (e) { console.warn('[articles] استنى الأرشيف: ' + e.message); }
      }
      // صفحة موقوفة: مش بنحذفها ولا بنغيّر نصها، بنخفيها من الجمهور لحد ما تتصلح
      if ((cfg.hiddenPages || []).indexOf(id) >= 0) {
        return send(res, 404, renderArticleMissing(cfg), 'text/html', req, { 'cache-control': 'no-store' });
      }
      // لو لسه مفيش داتا لايف: بنعرض المقال من الأرشيف بدل صفحة انتظار
      const d = state.data || { egypt: [], arab: [], world: [], news: [], worldNews: [], gameNews: [], social: [], facebook: [], wiki: [], gamesTop: [] };
      const v = prepare(d, cfg);
      const trendItems = [].concat(
        v.egypt || [],
        (v.arab || []).reduce((a, c) => a.concat(c.trends || []), []),
        (v.world || []).reduce((a, c) => a.concat(c.trends || []), []),
      );
      const live = [].concat(v.news || [], v.gameNews || [], v.worldNews || [], v.social || [], v.facebook || [], trendItems).find((x) => x && x.id === id);
      let it = null;
      if (live && live.art) it = live;
      else {
        const rec = summary.get(id);
        if (rec && rec.x && summary.visible(rec, cfg)) {
          // السجلات في الأرشيف مش متخزن فيها id، فبنستخدم id اللي جاي من اللينك نفسه
          it = { id, title: rec.t, url: rec.u, source: rec.s, image: rec.i, publishedAt: rec.p, section: rec.sec, art: rec.x };
        }
      }
      // المصدر المثبّت من أول مرة بيفضل هو اللي على الصفحة، حتى لو الفيد غيّره
      if (it) it.source = summary.pinnedSource(id) || it.source;
      if (it) it.sourceUrl = summary.pinnedSourceUrl(id) || it.sourceUrl;
      // مفيش نشر من غير تفسير: الصفحة مش بتظهر غير لما النص يكون مكتوب وجاهز
      if (!it || !it.art) return send(res, 404, renderArticleMissing(cfg), 'text/html', req);
      return send(res, 200, renderArticle(it, cfg), 'text/html', req, { 'cache-control': 'public, max-age=120' });
    }

    if (path === '/privacy') {
      return send(res, 200, renderPrivacy(store.load()), 'text/html', req, { 'cache-control': 'public, max-age=3600' });
    }

    if (path === '/about') {
      return send(res, 200, renderAbout(store.load()), 'text/html', req, { 'cache-control': 'public, max-age=3600' });
    }

    if (path === '/terms') {
      return send(res, 200, renderTerms(store.load()), 'text/html', req, { 'cache-control': 'public, max-age=3600' });
    }

    if (path === '/contact' && req.method !== 'POST') {
      const q = new URL(req.url, 'http://x').searchParams;
      const opts = {};
      if (q.get('ok')) opts.sent = true;
      if (q.get('err')) opts.error = String(q.get('err')).slice(0, 200);
      return send(res, 200, renderContact(store.load(), opts), 'text/html', req, { 'cache-control': 'no-store' });
    }

    if (path === '/contact' && req.method === 'POST') {
      // رسالة من القارئ: بتتسجل في ريبو الحالة عشان تظهر للمحرر
      try {
        const form = parseForm(await readBody(req));
        if (form.site) return redirect(res, '/contact?ok=1'); // فخ للبوتات
        const msg = String(form.message || '').trim();
        if (msg.length < 5) return redirect(res, '/contact?err=' + encodeURIComponent('اكتب رسالة أطول من كده'));
        const rec = {
          at: Date.now(),
          name: String(form.name || '').slice(0, 80),
          email: String(form.email || '').slice(0, 120),
          message: msg.slice(0, 4000),
          ip: String(ip || '').slice(0, 60),
        };
        let list = [];
        try {
          const f = await store.ghGetFile('messages.json');
          if (f && f.text) list = JSON.parse(f.text) || [];
          if (!Array.isArray(list)) list = [];
        } catch { list = []; }
        list.unshift(rec);
        list = list.slice(0, 500);
        await store.ghPutFile('messages.json', JSON.stringify(list), 'contact message ' + new Date().toISOString());
        console.log('[contact] رسالة جديدة من ' + (rec.email || 'بدون إيميل'));
        return redirect(res, '/contact?ok=1');
      } catch (e) {
        console.error('[contact] فشل حفظ الرسالة:', String((e && e.message) || e));
        return redirect(res, '/contact?err=' + encodeURIComponent('حصلت مشكلة، جرّب تاني أو ابعت على الإيميل'));
      }
    }

    if (path === '/matches') {
      const fixtures = require('./fixtures');
      const d = url.searchParams.get('d') || fixtures.cairoDate(0);
      const fx = await fixtures.loadDay(d);
      return send(res, 200, matchesSection(fx), 'text/html', req);
    }

    if (path === '/api/fixtures') {
      const fixtures = require('./fixtures');
      const d = url.searchParams.get('d');
      const fx = d ? await fixtures.loadDay(d) : await fixtures.loadLive();
      return send(res, 200, JSON.stringify(fx || { days: [] }), 'application/json', req);
    }

    if (path === '/hero.jpg' || path === '/favicon.ico') {
      if (path === '/favicon.ico') return send(res, 204, '', 'text/plain', req);
      const img = require('fs').readFileSync(require('path').join(__dirname, 'hero.jpg'));
      return send(res, 200, img, 'image/jpeg', req);
    }

    if (path === '/og.jpg') {
      const img = require('fs').readFileSync(require('path').join(__dirname, 'og.jpg'));
      return send(res, 200, img, 'image/jpeg', req, { 'cache-control': 'public, max-age=86400' });
    }

    if (path === '/sitemap.xml') {
      const base = process.env.SITE_URL || 'https://trend24news.vercel.app';
      // السايت ماب عمره ما بيرجع فاضي: لو الداتا لسه بتتجهز بنخدم اخر نسخة سليمة
      const serveLast = async () => {
        let last = smLast;
        if (!last) { try { last = fs.readFileSync(SM_FILE, 'utf8'); } catch { last = ''; } }
        if (!last) {
          // بنحاول تلات مرات: قراءة الريبو ساعات بتفشل أو تتأخر أول دقيقة بعد boot
          for (let i = 0; i < 3 && !last; i++) {
            await smRestore();
            last = smLast;
            if (!last) await new Promise((r) => setTimeout(r, 1500));
          }
        }
        if (last) return send(res, 200, last, 'application/xml', req, { 'cache-control': 'public, max-age=60' });
        return send(res, 503, 'sitemap warming up', 'text/plain', req, { 'cache-control': 'no-store', 'retry-after': '30' });
      };
      // السايت ماب مش محتاج الفيد اللايف: الأرشيف لوحده كفاية، فبنستناه ونبني منه
      if (summary.archiveReady && !summary.archiveReady()) {
        try {
          await Promise.race([summary.loadArchive(), new Promise((r) => setTimeout(r, 15000))]);
        } catch {}
      }
      if (!state.data && !(summary.archiveReady && summary.archiveReady())) return serveLast();
      const cfg = store.load();
      const seen = new Set();
      const rows = [];
      try {
        if (state.data) {
          const v = prepare(state.data, cfg);
          const trendPages = [].concat(
            v.egypt || [],
            (v.arab || []).reduce((a, c) => a.concat(c.trends || []), []),
            (v.world || []).reduce((a, c) => a.concat(c.trends || []), []),
          );
          [].concat(v.news || [], v.gameNews || [], v.worldNews || [], v.social || [], v.facebook || [], trendPages).forEach((x) => {
            if (!x || !x.id || !x.art || !String(x.art).trim() || seen.has(x.id)) return;
            if ((cfg.hiddenPages || []).indexOf(x.id) >= 0) return; // الصفحات الموقوفة مش في السايت ماب
            if (!imgcheck.cachedOk(x.image)) return;
            seen.add(x.id);
            const lm = x.publishedAt ? new Date(x.publishedAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
            rows.push('  <url><loc>' + base + '/n/' + x.id + '</loc><lastmod>' + lm + '</lastmod><changefreq>hourly</changefreq><priority>0.7</priority></url>');
          });
        }
      } catch {}
      // كل صفحة حية عندها تفسير بتدخل السايت ماب، مش بس اللي على الرئيسية
      summary.recentIds(20000).forEach((r) => {
        if (!r || !r.id || seen.has(r.id)) return;
        if ((cfg.hiddenPages || []).indexOf(r.id) >= 0) return;
        if (!r.x || !String(r.x).trim()) return; // مفيش صفحة من غير تفسير
        if (!summary.visible(r, cfg)) return;
        seen.add(r.id);
        const lm2 = r.p ? new Date(r.p).toISOString().slice(0, 10) : (r.at ? new Date(r.at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
        rows.push('  <url><loc>' + base + '/n/' + r.id + '</loc><lastmod>' + lm2 + '</lastmod><changefreq>daily</changefreq><priority>0.6</priority></url>');
      });
      // لو طلع سايت ماب من غير أي مقال، يبقى الداتا لسه مش جاهزة: 503 بدل خمس لينكات
      if (!rows.length) return serveLast();
      // صفحات ثابتة لازم تبان للزوار ولجوجل
      const today0 = new Date().toISOString().slice(0, 10);
      [['/about', '0.5'], ['/privacy', '0.3'], ['/terms', '0.3'], ['/contact', '0.4']].forEach((pp) => {
        rows.push('  <url><loc>' + base + pp[0] + '</loc><lastmod>' + today0 + '</lastmod><changefreq>monthly</changefreq><priority>' + pp[1] + '</priority></url>');
      });
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        '  <url><loc>' + base + '/</loc><lastmod>' + new Date().toISOString().slice(0, 10) +
        '</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>\n' +
        rows.slice(0, 20000).join('\n') + '\n</urlset>\n';
      smLast = xml;
      smPersist(xml);
      return send(res, 200, xml, 'application/xml', req, { 'cache-control': 'public, max-age=600' });
    }

    if (path === '/ads.txt') {
      return send(res, 200, 'google.com, pub-8574057739280522, DIRECT, f08c47fec0942fa0\n', 'text/plain', req, { 'cache-control': 'public, max-age=3600' });
    }

    if (path === '/robots.txt') {
      return send(res, 200, 'User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ' + (process.env.SITE_URL || 'https://trend24news.vercel.app') + '/sitemap.xml\n', 'text/plain', req);
    }

    // ---------- admin ----------
    if (path === '/admin' && req.method === 'GET') {
      if (!authed) return send(res, 200, loginPage(url.searchParams.get('e') === '1' ? 'الباسورد غلط. جرّب تاني.' : ''), 'text/html', req);
      const flash = url.searchParams.get('ok') || '';
      return send(res, 200, dashboard(state.data || { egypt: [], arab: [], news: [], wiki: [], world: [], worldNews: [], health: [] }, store.load(), store.csrf(), flash), 'text/html', req);
    }

    if (path === '/admin/login' && req.method === 'POST') {
      if (tooMany(ip)) return redirect(res, '/admin?e=1');
      const form = parseForm(await readBody(req));
      if (store.verify(form.password || '')) {
        clearFails(ip);
        const token = store.makeSession();
        return redirect(res, '/admin?ok=' + encodeURIComponent('أهلاً بيك'), {
          'set-cookie': COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + 30 * 24 * 3600,
        });
      }
      noteFail(ip);
      return redirect(res, '/admin?e=1');
    }

    if (path === '/admin/logout' && req.method === 'POST') {
      return redirect(res, '/admin', { 'set-cookie': COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
    }

    if (path === '/admin/action' && req.method === 'POST') {
      if (!authed) return redirect(res, '/admin');
      const form = parseForm(await readBody(req));
      if (form.csrf !== store.csrf()) return redirect(res, '/admin?ok=' + encodeURIComponent('الطلب مرفوض'));
      const cfg = store.load();
      const v = String(form.value || '').trim();
      let msg = 'اتحفظ';
      switch (form.action) {
        case 'add_word':
          if (v && !cfg.blockedWords.includes(v)) cfg.blockedWords.push(v);
          msg = v ? 'اتضافت الكلمة: ' + v : 'اكتب كلمة الأول';
          break;
        case 'del_word':
          cfg.blockedWords = cfg.blockedWords.filter((w) => w !== v);
          msg = 'اتشالت الكلمة';
          break;
        case 'toggle_source':
          cfg.blockedSources = cfg.blockedSources.includes(v)
            ? cfg.blockedSources.filter((s) => s !== v)
            : cfg.blockedSources.concat([v]);
          msg = cfg.blockedSources.includes(v) ? 'اتقفل المصدر: ' + v : 'اتفتح المصدر: ' + v;
          break;
        case 'add_source': {
          const name = String(form.name || '').trim();
          const url = String(form.url || '').trim();
          if (!/^https?:\/\//.test(url)) { msg = 'اكتب لينك كامل يبدأ بـ http'; break; }
          cfg.sources = cfg.sources || [];
          if (cfg.sources.some((x) => x.url === url)) { msg = 'المصدر ده موجود بالفعل'; break; }
          cfg.sources.push({ name: name || 'مصدر', url, addedAt: Date.now() });
          msg = 'اتضاف المصدر: ' + (name || url);
          break;
        }
        case 'del_source': {
          cfg.sources = (cfg.sources || []).filter((x) => x.url !== v);
          msg = 'اتشال المصدر';
          break;
        }
        case 'save_design': {
          const d = cfg.design || {};
          const num = (x, min, max, dflt) => { const n = Number(x); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };
          d.scale = num(form.scale, 80, 140, 100);
          d.radius = num(form.radius, 0, 28, 16);
          d.density = ['compact', 'normal', 'wide'].includes(String(form.density)) ? String(form.density) : 'normal';
          d.accent = /^#[0-9a-fA-F]{6}$/.test(String(form.accent || '')) ? String(form.accent) : '#e11d2e';
          d.accent2 = /^#[0-9a-fA-F]{6}$/.test(String(form.accent2 || '')) ? String(form.accent2) : '#f97316';
          cfg.design = d;
          msg = 'التصميم اتحدث';
          break;
        }
        case 'hide_item':
          if (v && !cfg.hiddenItems.includes(v)) cfg.hiddenItems.push(v);
          msg = 'العنصر اتخفي';
          break;
        case 'unhide_item':
          cfg.hiddenItems = cfg.hiddenItems.filter((k) => k !== v);
          msg = 'العنصر رجع';
          break;
        case 'save_sections':
          for (const k of ['egypt', 'matches', 'arab', 'news', 'games', 'wiki', 'world']) cfg.sections[k] = form['sec_' + k] === 'on';
          msg = 'الأقسام اتحدثت';
          break;
        case 'set_password': {
          const cur = String(form.current || '');
          const next = String(form.next || '');
          if (!store.verify(cur)) msg = 'الباسورد الحالي غلط';
          else if (next.length < 6) msg = 'الباسورد الجديد قصير (٦ حروف على الأقل)';
          else { store.setPassword(next); msg = 'الباسورد اتغير'; }
          break;
        }
        default:
          msg = 'مفيش حاجة اتعملت';
      }
      store.save();
      return redirect(res, '/admin?ok=' + encodeURIComponent(msg));
    }

    if (path === '/admin/action') return redirect(res, '/admin');

    if (path === '/') {
      if (!state.data) return send(res, 200, LOADING, 'text/html', req, { 'cache-control': 'no-store' });
      return send(res, 200, renderPage(state.data, store.load()), 'text/html', req, { 'cache-control': 'public, max-age=60' });
    }

    send(res, 404, '<h1>404</h1>', 'text/html', req);
  } catch (err) {
    console.error('[http]', err);
    send(res, 500, 'error', 'text/plain', req);
  }
});

store.hydrate().then(() => store.ensurePassword());
metrics.init().catch(() => {});
server.listen(PORT, () => {
  console.log('trend-24 on http://localhost:' + PORT + ' (refresh every ' + REFRESH_MIN + ' min)');
});
// نسخة السايت ماب والfeed بتترجع الأول، قبل أي refresh، عشان أول طلب بعد boot يلاقيها
smRestore().catch(() => {});
feedRestore().catch(() => {});
warmImageCache()
  .then(() => summary.loadArchive().catch(() => {}))
  .then(() => refresh())
  .then(() => setInterval(refresh, Math.max(3, REFRESH_MIN) * 60 * 1000))
;

process.on('SIGTERM', () => server.close(() => process.exit(0)));
