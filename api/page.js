'use strict';
// صفحة المقال: بتقرأ الأرشيف من ريبو الكود العام على HTTPS، من غير أي توكن
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';

const { renderArticle, renderArticleMissing } = require('../render');
const { siteConfig, visibleRec: visible, hiddenSet } = require('./_shared');

const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
const ROOT = RAW.replace(/\/archive$/, '');
let idxCache = { at: 0, map: null };
let edCache = { at: 0, map: null };

async function getJson(url, bust) {
  const u = bust ? url + (url.includes('?') ? '&' : '?') + 'v=' + Math.floor(Date.now() / 30000) : url;
  const r = await fetch(u, { headers: { 'user-agent': 'trend-24' } });
  if (!r.ok) return null;
  return r.json();
}

async function index() {
  if (idxCache.map && Date.now() - idxCache.at < 60000) return idxCache.map;
  const m = await getJson(RAW + '/index.json', true);
  if (m) idxCache = { at: Date.now(), map: m };
  return m || idxCache.map || {};
}

// ١ يناير ٢٠٢٧: تصحيح المحرر بيعيش في editorial.json، والنص ده هو اللي بيتعرض
// للقارئ، لكن snapshot ملف اليوم ممكن يفضل فيه النص القديم لحد ما الناشر يعيد
// نشر اليوم. الفلتر كان بيقرأ الـsnapshot (rec.x) بس، فصفحة اتصلح نصها كانت
// تفضل ٤٠٤ (0a32mdk). بقى بيقيّم النص المعروض نفسه: editorial.json لو موجود،
// وإلا الـsnapshot. قاعدة الحجب نفسها ما اتغيرتش.
async function editorial() {
  if (edCache.map && Date.now() - edCache.at < 30000) return edCache.map;
  try {
    const m = await getJson(ROOT + '/editorial.json', true);
    if (m && typeof m === 'object') edCache = { at: Date.now(), map: m };
  } catch (e) { /* الشبكة وقعت: بنكمل بالـsnapshot */ }
  return edCache.map || {};
}

// ٢٥ ديسمبر: الفيد بيظهر الكارت قبل ما الصفحة توصل للأرشيف بحوالى ١٠ دقايق
// (الكارت من الدورة الحية، والصفحة من الأرشيف المنشور)، فالقارئ كان بيدوس
// ويلاقى ٤٠٤. بدل الـ٤٠٤، بنجيب نفس الصفحة من المحرك الحى على Render
// ونرجّعها. لو ريندر نفسها مش لاقياها، بنرجّع صفحة «الخبر مش موجود» زى ما كانت.
// ١ يناير: الصفحة المخفية مش بتروح لريندر خالص — كان باب خلفي بيخلى الإخفاء
// ما ينفعش على أي id مش موجود في الفهرس، لأن ريندر بيرجع ٢٠٠ ويتمسح الفحص.
const LIVE = String(process.env.LIVE_BASE || 'https://trend-24.onrender.com').replace(/\/+$/, '');

async function liveFallback(id, send, cfg) {
  if (hiddenSet(cfg).has(String(id))) return send(404, renderArticleMissing(cfg), 'public, s-maxage=300, stale-while-revalidate=600');
  try {
    const r = await fetch(LIVE + '/n/' + encodeURIComponent(id), {
      headers: { 'user-agent': 'trend-24-vercel-fallback', accept: 'text/html' },
      signal: AbortSignal.timeout(6000),
    });
    if (r.ok) {
      const html = await r.text();
      if (html && html.length > 500 && !/الخبر مش موجود/.test(html.slice(0, 4000))) {
        return send(200, html, 'public, s-maxage=60, stale-while-revalidate=300');
      }
    }
  } catch (e) { /* ريندر بطيئة أو نايمة: بنكمّل للصفحة البديلة */ }
  return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
}

// ٢٥ ديسمبر: index.json بيتكتب مرة كل نشرة (٣٠ دقيقة)، وملفات الأيام بتتكتب في نفس
// اللحظة. فبين النشرتين ممكن id يكون موجود في ملف اليوم ومش موجود في index بعد.
// القارئ مش لازم يشوف ٤٠٤ عشان كده: لو index مالوش الـid بنجرب ملفات آخر ٣ أيام
// (بتوقيت القاهرة) قبل أي حاجة تانية.
async function findInRecentDays(id) {
  for (let i = 0; i < 3; i++) {
    let key = '';
    try {
      key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(new Date(Date.now() - i * 86400000));
    } catch (e) { key = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10); }
    const recs = await getJson(RAW + '/' + key + '.json', true);
    const rec = recs && recs[id];
    if (rec && rec.x) return rec;
  }
  return null;
}

module.exports = async function handler(req, res) {
  let id = '';
  try { id = new URL(req.url, 'http://localhost').searchParams.get('id') || ''; } catch (e) {}
  const cfg = await siteConfig();
  const send = (code, body, cache) => {
    res.statusCode = code;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', cache);
    res.end(body);
  };
  if (!/^[a-z0-9]{5,10}$/.test(id)) return send(404, renderArticleMissing(cfg), 'no-store');
  // ١ يناير: الإخفاء بيتفحص الأول وقبل أي قراءة، عشان الصفحة المخفية تبقى ٤٠٤
  // مهما كان مصدر المحتوى (أرشيف، ملف يوم، أو ريندر).
  if (hiddenSet(cfg).has(String(id))) return send(404, renderArticleMissing(cfg), 'public, s-maxage=300, stale-while-revalidate=600');
  const map = await index();
  const day = map[id];
  const recs = day ? await getJson(RAW + '/' + day + '.json', true) : null; // كسر كاش raw على ملف اليوم كمان
  let rec = recs && recs[id];
  if (!rec || !rec.x) rec = await findInRecentDays(id);
  if (!rec || !rec.x) return liveFallback(id, send, cfg);
  // النص المعروض: تصحيح المحرر لو موجود، وإلا الـsnapshot.
  const ed = await editorial();
  const art = (typeof ed[id] === 'string' && ed[id].trim()) ? ed[id] : rec.x;
  if (!visible(Object.assign({}, rec, { x: art }), cfg, id)) return send(404, renderArticleMissing(cfg), 'public, s-maxage=300, stale-while-revalidate=600');
  const it = { id, title: rec.t, url: rec.u, source: rec.s, image: rec.i, publishedAt: rec.p, section: rec.sec, art };
  return send(200, renderArticle(it, cfg), 'public, s-maxage=120, stale-while-revalidate=600');
};
