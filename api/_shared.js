'use strict';
// قراءة الأرشيف من ريبو الكود العام على HTTPS — من غير أي توكن
const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
const SITE = String(process.env.SITE_URL || 'https://trend24news.vercel.app').replace(/\/+$/, '');

const cache = new Map();
// ١ يناير ٢٠٢٧: القوايم اللي بتتغير من برّه الريبو (زي hidden.json) لازم تتقرا طازة.
// قبل كده الكاش كان ٦٠ ثانية، ولو الطلب فشل كان بيرجّع النسخة القديمة ويفضل
// يرجّعها، فإخفاء جديد قعد ٣٧ دقيقة مش شغال (0ruwevi و0z1p4y3 فضلوا ٢٠٠).
// بقى: عمر الكاش بيتحدد لكل ملف، وكسر كاش جيت هب كل ١٠ ثواني لـhidden.json،
// وطلب no-cache عشان شبكة جيت هب (Fastly) ترجع تسأل الأصل بدل ما تخدم نسخة قديمة.
async function getJson(name, ttlMs, bust, bustMs) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < (ttlMs || 120000)) return hit.v;
  try {
    const q = bust ? '?v=' + Math.floor(Date.now() / (bustMs || 30000)) : '';
    const headers = { 'user-agent': 'trend-24' };
    if (bust) {
      headers['cache-control'] = 'no-cache';
      headers.pragma = 'no-cache';
    }
    const r = await fetch(RAW + '/' + name + q, { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return hit ? hit.v : null;
    const v = await r.json();
    cache.set(name, { at: Date.now(), v });
    return v;
  } catch (e) {
    return hit ? hit.v : null;
  }
}

// ١ يناير ٢٠٢٧: الإخفاءات بقى ليها ملف مستقل archive/hidden.json.
// السبب: ناشر الأرشيف (publisher.js) بيكتب archive/site.json من إعدادات السيرفر
// كل دورة، فأي إخفاء اتعمل من برّه (تعديل في الريبو) كان بيتمسح في أول نشر —
// اتقاس: ٢٩٢٨ صفحة رجعت ظاهرة بعد ٢٨ دقيقة من إخفائها. القايمة دي محدش بيكتبها
// غير اللي بيخفي، وبتتقرا هنا جنب site.json، فالإخفاء بيفضل شغال مهما الناشر عمل.
async function fileHides() {
  // ١٠ ثواني كاش و١٠ ثواني كسر كاش: الإخفاء الجديد لازم يبان في حدود دقيقة.
  const v = await getJson('hidden.json', 10000, true, 10000);
  if (Array.isArray(v)) return v;
  if (v && Array.isArray(v.pages)) return v.pages;
  return [];
}

function hiddenSet(cfg) {
  if (cfg && cfg.__hiddenSet) return cfg.__hiddenSet;
  const s = new Set();
  for (const id of ((cfg && cfg.hiddenPages) || [])) s.add(String(id));
  if (cfg) cfg.__hiddenSet = s;
  return s;
}

// إعدادات الموقع المنشورة (التصميم والأقسام والصفحات المخفية) — من غير أي باسورد
async function siteConfig() {
  const store = require('../store');
  const base = store.load() || {};
  const [pub, extra] = await Promise.all([getJson('site.json', 30000, true), fileHides()]);
  const cfg = Object.assign({}, base);
  if (pub) {
    cfg.design = Object.assign({}, base.design, pub.design || {});
    cfg.sections = Object.assign({}, base.sections, pub.sections || {});
    cfg.hiddenPages = Array.isArray(pub.hiddenPages) ? pub.hiddenPages : base.hiddenPages;
    cfg.hiddenItems = Array.isArray(pub.hiddenItems) ? pub.hiddenItems : base.hiddenItems;
  }
  if (extra.length) {
    const set = new Set(((cfg.hiddenPages) || []).map(String));
    for (const id of extra) set.add(String(id));
    cfg.hiddenPages = Array.from(set);
  }
  return cfg;
}

function visibleRec(rec, cfg, id) {
  if (!rec) return false;
  if (rec.alt) return false;
  if (hiddenSet(cfg).has(String(id))) return false;
  const kind = rec.sec === 'games' ? 'gamenews' : rec.sec === 'worldnews' ? 'worldnews' : rec.sec === 'social' ? 'social' : rec.sec === 'facebook' ? 'facebook' : 'news';
  if (((cfg && cfg.hiddenItems) || []).includes(kind + '|' + String(rec.t || '').trim())) return false;
  if (((cfg && cfg.blockedSources) || []).includes(rec.s)) return false;
  const { isExplicit } = require('../filter');
  if (isExplicit(rec.t, (cfg && cfg.blockedWords) || [])) return false;
  if (isExplicit(rec.x, (cfg && cfg.blockedWords) || [])) return false;
  return true;
}

// الفيد والرئيسية مايعرضوش كارت لصفحة مخفية: الكارت بيفتح ٤٠٤ للقارئ.
function filterHidden(data, cfg) {
  if (!data || typeof data !== 'object') return data;
  const hid = hiddenSet(cfg);
  if (!hid.size) return data;
  const out = {};
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (!Array.isArray(v)) { out[k] = v; continue; }
    out[k] = v.filter((it) => !(it && it.id != null && hid.has(String(it.id))));
  }
  return out;
}

// ١ يناير ٢٠٢٧: تصحيح المحرر بيعيش في editorial.json (جذر الريبو)، والنص ده هو
// اللي بيتعرض للقارئ، لكن snapshot ملف اليوم ممكن يفضل فيه النص القديم لحد ما
// الناشر يعيد نشر اليوم. كل حتة بتقرر تظهر الصفحة ولا لأ (صفحة المقال، السايت
// ماب، الرئيسية، الفيد) لازم تقيّم النص المعروض نفسه مش الـsnapshot.
const ROOT = RAW.replace(/\/archive$/, '');
async function rootJson(name, ttlMs) {
  const key = 'root:' + name;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (ttlMs || 30000)) return hit.v;
  try {
    const r = await fetch(ROOT + '/' + name + '?v=' + Math.floor(Date.now() / 30000), {
      headers: { 'user-agent': 'trend-24', 'cache-control': 'no-cache', pragma: 'no-cache' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return hit ? hit.v : null;
    const v = await r.json();
    cache.set(key, { at: Date.now(), v });
    return v;
  } catch (e) {
    return hit ? hit.v : null;
  }
}

// كاش ٣٠ ثانية زي باقي القوايم
async function editorialMap() {
  const m = await rootJson('editorial.json', 30000);
  return (m && typeof m === 'object') ? m : {};
}

function withEditorial(rec, ed, id) {
  if (!rec) return rec;
  const t = ed && typeof ed[id] === 'string' && ed[id].trim() ? ed[id] : null;
  return t ? Object.assign({}, rec, { x: t }) : rec;
}

// النص المعروض للقارئ: تصحيح المحرر لو موجود، وإلا الـsnapshot
async function shownArt(id, rec) {
  if (!rec) return '';
  const ed = await editorialMap();
  const t = ed[id];
  return (typeof t === 'string' && t.trim()) ? t : rec.x;
}

// بوابة الظهور على النص المعروض (نفس قاعدة الحجب، النص بس اللي بيتغير)
async function visibleShown(rec, cfg, id) {
  const ed = await editorialMap();
  return visibleRec(withEditorial(rec, ed, id), cfg, id);
}

// كارت لازم يفتح صفحة شغالة: بنقيّم نفس بوابة الظهور على النص المعروض.
// الكارت اللي مش لاقيين له سجل في الأرشيف بنسيبه زي ما كان (ممكن يكون لسه
// ما اتنشرش، والمحرك الحى بيرد عليه).
async function filterCards(data, cfg) {
  if (!data || typeof data !== 'object') return data;
  const ed = await editorialMap();
  const map = await getJson('index.json', 300000);
  const dayCache = {};
  const hid = hiddenSet(cfg);
  const keepCard = async (it) => {
    if (!it || it.id == null) return true;
    const id = String(it.id);
    if (hid.has(id)) return false;
    const day = map && map[id];
    if (!day) return true;
    if (!(day in dayCache)) dayCache[day] = await getJson(day + '.json', 300000, true);
    const recs = dayCache[day];
    if (!recs || !recs[id]) return true;
    return visibleRec(withEditorial(recs[id], ed, id), cfg, id);
  };
  const out = {};
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (!Array.isArray(v)) { out[k] = v; continue; }
    const keep = [];
    for (const it of v) { if (await keepCard(it)) keep.push(it); }
    out[k] = keep;
  }
  return out;
}

function send(res, code, body, type, cache) {
  res.statusCode = code;
  res.setHeader('content-type', type || 'text/html; charset=utf-8');
  res.setHeader('cache-control', cache || 'public, s-maxage=60, stale-while-revalidate=600');
  res.end(body);
}

module.exports = { RAW, SITE, getJson, siteConfig, send, visibleRec, hiddenSet, filterHidden, filterCards, editorialMap, withEditorial, shownArt, visibleShown };
