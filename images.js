'use strict';
// صور صفوف الترند: من صفحة الخبر نفسه، ولو مفيش صورة خالص بنرسم بديل بلون القسم
const imgcheck = require('./imgcheck');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const TTL = 12 * 60 * 60 * 1000;
// نتيجة فاضية متخزنة ١٢ ساعة كانت بتقفل الصفحة: أول محاولة بتفشل (429/403/تايم أوت)
// فالصف يفضل من غير صورة لحد بكرة. الفشل بيتخزن دقايق بس وبعدها بنحاول تاني.
const NEG_TTL = 8 * 60 * 1000;
const cache = new Map(); // url -> { at, img }
const gnews = new Map(); // google-news url -> { at, url }
const rssCache = new Map(); // trend name -> { at, urls }
const BAD = /(^https?:\/\/news\.google\.com)|(lh3\.googleusercontent\.com\/J6_coFbogxhRI9iM864NL)/i;
// كاش جوجل ممنوع كصورة خبر (قرار ٢٢ ديسمبر): صغيرة، مقصوصة، وهوتلينك بيتقطع.
// لو مفيش صورة من الصحيفة نفسها، العنصر بيفضل من غير صورة.
const GOOGLE_THUMB = /(encrypted-tbn\d*\.gstatic\.com)|(\/\/t\d\.gstatic\.com\/)|(googleusercontent\.com\/(?:s\d+|.*=s\d+))|(\/imgres\?)/i;

// بحث جوجل نيوز باسم الترند نفسه: بيجيب مقالات عن الشخص أو الموضوع ده بالتحديد
async function newsSearch(title, limit) {
  const q = '"' + String(title || '').replace(/^#/, '').replace(/["“”]/g, ' ').trim() + '"';
  const hit = rssCache.get(q);
  if (hit && Date.now() - hit.at < ((hit.urls && hit.urls.length) ? TTL : NEG_TTL)) return hit.urls;
  let urls = [];
  try {
    const res = await fetch('https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=ar&gl=EG&ceid=EG:ar', {
      headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const xml = await res.text();
      const norm = (s) => String(s || '').replace(/[أإآ]/g, 'ا').replace(/^#/, '').replace(/\s+/g, ' ').trim();
      const needle = norm(title);
      const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      const all = [];
      const matched = [];
      for (const it of items) {
        const l = (it.match(/<link>([^<]+)<\/link>/) || [])[1];
        const t = (it.match(/<title>([^<]+)<\/title>/) || [])[1] || '';
        if (!l || !/news\.google\.com\/rss\/articles/i.test(l)) continue;
        all.push(l);
        if (needle && norm(t).indexOf(needle) >= 0) matched.push(l);
      }
      urls = (matched.length ? matched : all).slice(0, Math.max(1, limit || 5));
    }
  } catch {
    urls = [];
  }
  rssCache.set(q, { at: Date.now(), urls });
  return urls;
}

// لينكات جوجل نيوز مش بترجع صورة الخبر، فبنفك اللينك الأول لصفحة الصحيفة نفسها
async function resolveGoogleNews(url) {
  if (!/news\.google\.com\/rss\/articles/i.test(url)) return url;
  const hit = gnews.get(url);
  if (hit && Date.now() - hit.at < (hit.url ? TTL : NEG_TTL)) return hit.url;
  let out = '';
  try {
    const page = await fetch(url, {
      headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(7000),
    });
    if (page.ok) {
      const html = await page.text();
      const id = (html.match(/data-n-a-id="([^"]+)"/) || [])[1];
      const ts = (html.match(/data-n-a-ts="([^"]+)"/) || [])[1];
      const sg = (html.match(/data-n-a-sg="([^"]+)"/) || [])[1];
      if (id && ts && sg) {
        const inner = JSON.stringify(['garturlreq', [['X', 'X', ['X', 'X'], null, null, 1, 1, 'EG:ar', null, 1, null, null, null, null, null, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, ts, sg]);
        const body = new URLSearchParams({ 'f.req': JSON.stringify([[['Fbv4je', inner, null, 'generic']]]) });
        const res = await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
          method: 'POST',
          headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: body.toString(),
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const txt = await res.text();
          const m = txt.match(/garturlres\\?",\\?"(https?:\/\/[^\\"]+)/);
          if (m) out = m[1];
        }
      }
    }
  } catch {
    out = '';
  }
  gnews.set(url, { at: Date.now(), url: out });
  return out;
}

function decodeEnt(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x2F;/gi, '/');
}

async function ogImage(url) {
  if (!/^https?:/.test(String(url || ''))) return '';
  // صفحة بحث/كاش جوجل مش مصدر صورة: اللي هترجعه صورة من كاشها
  if (/(^|\.)google\.(com|[a-z]{2,3})\//i.test(String(url)) || GOOGLE_THUMB.test(String(url))) return '';
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG_TTL)) return hit.img;
  let img = '';
  try {
    const res = await fetch(url, {
      // ٣٠ ديسمبر (باندويث): og:image في أول الصفحة، فبنطلب أول ١٢٠ كيلو بس
      // بدل ما ننزّل مقال كامل ممكن يوصل ميجا عشان سطر واحد.
      headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8', range: 'bytes=0-120000' },
      signal: AbortSignal.timeout(7000),
      redirect: 'follow',
    });
    if (res.ok) {
      const type = String(res.headers.get('content-type') || '');
      if (!type || /html|xml|text/i.test(type)) {
        const html = (await res.text()).slice(0, 250000);
        const m = html.match(/<meta[^>]+property=["']og:image(?::url)?["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::url)?["']/i) ||
          html.match(/<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i);
        if (m) {
          img = decodeEnt(m[1]).trim();
          if (!/^https?:\/\//.test(img) || BAD.test(img)) img = '';
        }
      }
    }
  } catch {
    img = '';
  }
  cache.set(url, { at: Date.now(), img });
  return img;
}

// بديل مضمون: مربع متدرج فيه أول حرف من الترند، من غير أي طلب شبكة
function fallbackArt(seed) {
  const s = String(seed || '').trim();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  const letter = s.replace(/^#/, '').slice(0, 1) || 'ت';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="132" height="99" viewBox="0 0 132 99">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="hsl(' + hue + ',70%,58%)"/>' +
    '<stop offset="1" stop-color="hsl(' + ((hue + 34) % 360) + ',74%,42%)"/></linearGradient></defs>' +
    '<rect width="132" height="99" fill="url(#g)"/>' +
    '<text x="66" y="66" font-family="Tajawal,Tahoma,Arial,sans-serif" font-size="44" font-weight="700" fill="#fff" fill-opacity="0.92" text-anchor="middle">' +
    letter + '</text></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
}

// صورة من ويكيبيديا العربية لو الترند شخصية أو حدث معروف
const UA_WIKI = 'Trend24Bot/1.0 (https://trend24news.vercel.app; contact: ahmedm1993eg@gmail.com)';
let wikiBlockedUntil = 0;
async function wikiThumb(q) {
  const key = 'wiki:' + q;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG_TTL)) return hit.img;
  let img = '';
  if (Date.now() > wikiBlockedUntil) {
    try {
      const api = 'https://ar.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=1&gsrsearch=' +
        encodeURIComponent(q) + '&prop=pageimages&piprop=thumbnail&pithumbsize=800&pilicense=any';
      const res = await fetch(api, { headers: { 'user-agent': UA_WIKI }, signal: AbortSignal.timeout(6000) });
      if (res.status === 429 || res.status === 503) {
        wikiBlockedUntil = Date.now() + 10 * 60 * 1000;
      } else if (res.ok) {
        const j = await res.json();
        const pages = (j && j.query && j.query.pages) || {};
        for (const k of Object.keys(pages)) {
          const t = pages[k] && pages[k].thumbnail && pages[k].thumbnail.source;
          if (t && /^https?:\/\//.test(t)) { img = t; break; }
        }
      }
    } catch {
      img = '';
    }
  }
  cache.set(key, { at: Date.now(), img });
  return img;
}

// صورة من يوتيوب لو المقال مش راضي يديني صورة (الصحف المصرية بترفض البوتات)
async function ytThumb(q) {
  const key = 'yt:' + q;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG_TTL)) return hit.img;
  let img = '';
  try {
    const res = await fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&sp=EgIQAQ%253D%253D', {
      headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const html = await res.text();
      const ids = [];
      const re = /"videoId":"([\w-]{11})"/g;
      let m;
      while ((m = re.exec(html)) && ids.length < 4) if (ids.indexOf(m[1]) < 0) ids.push(m[1]);
      if (ids.length) img = 'https://i.ytimg.com/vi/' + ids[0] + '/maxresdefault.jpg';
    }
  } catch {
    img = '';
  }
  cache.set(key, { at: Date.now(), img });
  return img;
}

// بيملا الصور لصفوف الترند بالترتيب، وبيرجع عدد اللي لقى لهم صورة
async function fill(items, opts) {
  // الصف اللي شايل صورة الفيد كبديل لسه قابل للترقية: بنجرب صورة الصحيفة عليه
  const list = (items || []).filter((it) => it && (!it.image || it.imgFallback));
  if (!list.length) return 0;
  const limit = Math.max(1, (opts && opts.limit) || 40);
  const conc = Math.max(1, (opts && opts.concurrency) || 3);
  // الصحف المصرية والخليجية بتحسب الطلبات المتلزقة وترد 429/403.
  // بنباعد بين الطلبات شوية عشوائي: أبطأ، بس الصورة بتوصل بدل ما تترفض.
  const space = opts && opts.space != null ? Math.max(0, Number(opts.space) || 0) : 350;
  const work = list.slice(0, limit);
  let found = 0;
  let i = 0;
  async function worker() {
    while (i < work.length) {
      const it = work[i++];
      if (space) await new Promise((r) => setTimeout(r, space + Math.floor(Math.random() * space)));
      const urls = []
        .concat(it.url && !/^https?:\/\/(x|twitter)\.com/.test(it.url) ? [it.url] : [])
        .concat((it.news || []).map((n) => n && n.url).filter(Boolean).slice(0, 2));
      for (const u of urls) {
        const target = /news\.google\.com\/rss\/articles/i.test(u) ? await resolveGoogleNews(u) : u;
        if (!target) continue;
        const img = await ogImage(target);
        if (img) { it.image = img; it.imgFallback = false; found++; break; }
      }
      if (!it.image) {
        const cands = await newsSearch(it.title, 2);
        for (const u of cands) {
          if (urls.indexOf(u) >= 0) continue;
          const target = await resolveGoogleNews(u);
          if (!target) continue;
          const img = await ogImage(target);
          if (img) { it.image = img; it.imgFallback = false; found++; break; }
        }
      }
      if (!it.image) {
        const w = await wikiThumb(it.title);
        if (w) { it.image = w; found++; }
      }
      if (!it.image) {
        const q = (it.news && it.news[0] && it.news[0].title) || it.title;
        const img = await ytThumb(q);
        if (img) { it.image = img; found++; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(conc, work.length) }, worker));
  return found;
}

function isGoogleThumb(u) { return GOOGLE_THUMB.test(String(u || '')); }

// صورة الفيد (نسخة جوجل من صورة الخبر نفسه) بتتحط كبديل بس، ومش قبل فحص المقاس:
// صورة صغيرة متقصوصة أسوأ من مفيش صورة. أول ما جلب الصحيفة ينجح بنرقّيها.
const sizeCache = new Map();
// صورة الفيد بتوصل ٣٠٠×١٦٨ تقريباً. الصفوف دي بتتعرض في كارت ٨٤×٦٤ (٩٢×٧٠ على الموبايل)،
// يعني ٣٠٠ بكسل عرض كفاية. أقل من كده بيبقى مهروس، وساعتها فاضي أحسن.
const THUMB_MIN_W = 280;
const THUMB_MIN_H = 150;
async function sizeOk(url) {
  const u = String(url || '');
  if (!/^https?:\/\//i.test(u)) return false;
  const hit = sizeCache.get(u);
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.ok;
  let ok = false;
  try {
    const r = await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(9000) });
    if (r.ok && /^image\//i.test(String(r.headers.get('content-type') || ''))) {
      const buf = Buffer.from(await r.arrayBuffer());
      const d = imgcheck.dims(buf);
      ok = !!(d && d.w >= THUMB_MIN_W && d.h >= THUMB_MIN_H && buf.length >= 5000);
    }
  } catch { ok = false; }
  sizeCache.set(u, { at: Date.now(), ok });
  return ok;
}

// بيملا صورة الفيد كبديل للصفوف اللي لسه من غير صورة (بعد ما جلب الصحيفة يفشل)
async function feedFallback(items) {
  let n = 0;
  for (const it of items || []) {
    if (!it || it.image || !it.feedImage) continue;
    if (!(await sizeOk(it.feedImage))) continue;
    it.image = it.feedImage;
    it.imgFallback = true;
    n++;
  }
  return n;
}

module.exports = { ogImage, ytThumb, wikiThumb, newsSearch, fallbackArt, fill, resolveGoogleNews, cache, gnews, rssCache, isGoogleThumb, sizeOk, feedFallback };
