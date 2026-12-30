'use strict';
// فحص صورة الخبر قبل النشر: لازم صورة حقيقية، بحجم معقول، ومش شعار ولا بيكسل تتبع.
// قاعدة أحمد: مفيش خبر يتنشر من غير تفسير ومن غير صورة كويسة.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

// مستويين: صارم (الافتراضي) ومخفف لو الصور الكويسة مش موجودة أصلاً
const LEVELS = {
  strict: { bytes: 15000, w: 400, h: 225 },
  loose: { bytes: 8000, w: 320, h: 180 },
};
let level = 'strict';
function limits() {
  const base = LEVELS[level] || LEVELS.strict;
  return {
    bytes: Math.max(1000, Number(process.env.IMG_MIN_BYTES || 0) || base.bytes),
    w: Math.max(1, Number(process.env.IMG_MIN_W || 0) || base.w),
    h: Math.max(1, Number(process.env.IMG_MIN_H || 0) || base.h),
  };
}
const MAX_BYTES = 8 * 1024 * 1024;
// ٣٠ ديسمبر: الباندويث بقى خطر حقيقي (٤.٧٩ من ٥ جيجا في الشهر). الصورة اللي عدّت
// مش بتتغير، فمفيش سبب نعيد تنزيلها كل ٦ ساعات — أسبوع مرة واحدة كفاية.
const OK_TTL = 7 * 24 * 60 * 60 * 1000; // صورة عدت: مش بنعيد فحصها غير بعد أسبوع
const BAD_TTL = 12 * 60 * 60 * 1000; // صورة رسبت رسوب حقيقي: بعد ١٢ ساعة (كانت نص ساعة)
// فشل مؤقت (429/403/408/5xx/تايم أوت/شبكة) مش حقيقة عن الصورة، هو حقيقة عن اللحظة:
// بنخزنه دقيقتين بس وبعدها بنعيد، وعمره ما بيتحسب رسوب نهائي.
const TRANSIENT_TTL = 60 * 60 * 1000; // 429/تايم أوت: بعد ساعة (كانت دقيقتين)

const cache = new Map(); // url -> { at, ok, reason, w, h, bytes }
const stats = { checked: 0, ok: 0, bad: 0, heldNoSummary: 0, heldNoImage: 0, lastAt: 0, reasons: {}, bytes: 0, fetches: 0 };

// شعارات وأيقونات وأفاتارات وبيكسلات: مالهاش لازمة كصورة خبر
const BAD_URL = /(\/logo|\/logos?\/|sprite|favicon|placeholder|\/icon[s]?\/|\/avatar|default[-_]?(image|img|thumb)|blank\.(gif|png)|pixel\.(gif|png)|spacer\.(gif|png)|1x1|transparent\.(gif|png))(\?|$|\/)/i;
const BAD_EXT = /\.(svg|ico)(\?|$)/i;
// صور من كاش جوجل (encrypted-tbn*.gstatic.com وغيرها): مش صورة الخبر نفسه،
// بتبقى صغيرة ومقصوصة والهوتلينك بيتقطع. قرار ٢٢ ديسمبر: مبنختارهاش خالص،
// ولو مفيش غيرها الصفحة بتفضل من غير صورة — أحسن من صورة رخيصة أو مكسورة.
const GOOGLE_THUMB = /(encrypted-tbn\d*\.gstatic\.com)|(\/\/t\d\.gstatic\.com\/)|(googleusercontent\.com\/(?:s\d+|.*=s\d+))|(\/imgres\?)/i;

function dims(buf) {
  try {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
        }
        if (m === 0xd8 || m === 0xd9) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) break;
        i += 2 + len;
      }
      return null;
    }
    if (buf.length > 24 && buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (buf.length > 30 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
      const kind = buf.slice(12, 16).toString('ascii');
      if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    }
    if (buf.length > 10 && buf.slice(0, 3).toString('ascii') === 'GIF') {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
  } catch {
    return null;
  }
  return null;
}

// بعض المصادر بتدي نسخة صغيرة في الـ RSS، وفي نفس المسار نسخة كبيرة:
// BBC مثلاً /ace/standard/240/ بتبقى /ace/standard/800/ بنفس الصورة. بنرفّع الحجم قبل الفحص
function upgrade(url) {
  const u = String(url || '');
  const bbc = u.replace(/\/(standard|ace|news|ic)\/(240|320|480|640)\//i, '/$1/800/');
  return bbc;
}

// الفحص نفسه: طلب واحد للصورة، وبنقرا أول جزء منها ونقيسه
async function verify(url) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, reason: 'not-http' };
  if (BAD_EXT.test(u)) return { ok: false, reason: 'svg-or-ico' };
  if (BAD_URL.test(u)) return { ok: false, reason: 'logo-or-placeholder' };
  // صورة من كاش جوجل مسموحة كبديل، بس بمقاس أكبر: الصغيرة المتقصوصة أسوأ من فاضي
  const thumb = GOOGLE_THUMB.test(u);
  // ٣٠ ديسمبر (باندويث): المفتاح كان بيبدأ باسم المستوى (strict/loose)، فأي تبديل
  // للمستوى كان بيلغي الكاش كله ويعيد تنزيل كل الصور — دورة واحدة نزّلت ١١ ميجا كده.
  const ck = u;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < (hit.ok || hit.soft ? OK_TTL : hit.transient ? TRANSIENT_TTL : BAD_TTL)) return hit;

  let out = { at: Date.now(), ok: false, reason: 'fetch-failed' };
  try {
    const res = await fetch(u, {
      headers: { 'user-agent': UA, 'accept': 'image/*,*/*;q=0.8', 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) {
      out = { at: Date.now(), ok: false, reason: 'http-' + res.status };
    } else if (!/^image\//.test(ct)) {
      out = { at: Date.now(), ok: false, reason: 'not-image:' + ct.slice(0, 24) };
    } else if (/svg/.test(ct)) {
      out = { at: Date.now(), ok: false, reason: 'svg' };
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      const d = dims(buf);
      const bytes = buf.length;
      // ٣٠ ديسمبر: بنعدّ اللي بينزل فعلاً عشان نقيس الباندويث قبل وبعد
      stats.bytes += bytes; stats.fetches += 1;
      const lim = limits();
      if (bytes < 1000) {
        out = { at: Date.now(), ok: false, reason: 'too-small', bytes };
      } else if (bytes > MAX_BYTES) {
        out = { at: Date.now(), ok: false, soft: true, reason: 'too-big', bytes };
      } else if (thumb) {
        // صورة الفيد (كاش جوجل) ليها حكم لوحدها: الصف بيتعرض ٨٤×٦٤ (٩٢×٧٠ موبايل)،
        // فـ ٢٨٠×١٥٠ كفاية. أقل من كده = فاضي أحسن من صورة مهروسة.
        if (!d) out = { at: Date.now(), ok: false, reason: 'thumb-no-dims', bytes };
        else if (d.w < 280 || d.h < 150 || bytes < 5000) out = { at: Date.now(), ok: false, reason: 'thumb-too-small', bytes, w: d.w, h: d.h };
        else out = { at: Date.now(), ok: true, reason: 'thumb-ok', bytes, w: d.w, h: d.h };
      } else if (bytes < lim.bytes) {
        out = { at: Date.now(), ok: false, soft: true, reason: 'small-file', bytes };
      } else if (!d) {
        out = { at: Date.now(), ok: false, soft: true, reason: 'no-dims', bytes };
      } else if (d.w < lim.w || d.h < lim.h) {
        out = { at: Date.now(), ok: false, soft: true, reason: 'small-image', bytes, w: d.w, h: d.h };
      } else {
        out = { at: Date.now(), ok: true, reason: '', bytes, w: d.w, h: d.h };
      }
    }
  } catch (e) {
    out = { at: Date.now(), ok: false, reason: 'error:' + String((e && e.message) || e).slice(0, 40) };
  }
  if (!out.ok) out.transient = /http-(429|403|408|5\d\d)|timeout|error:/i.test(String(out.reason || ''));
  cache.set(ck, out);
  return out;
}

// بيمشي على الشجرة كلها: أي عنصر عنده لينك وصورة بيتفحص
function items(data) {
  if (!data || typeof data !== 'object') return [];
  const out = [];
  const seen = new Set();
  const add = (sec) => (v) => {
    if (!v || typeof v !== 'object' || seen.has(v) || !v.url) return;
    seen.add(v);
    v.__sec = sec;
    out.push(v);
  };
  const addAll = (a, sec) => { if (Array.isArray(a)) a.forEach(add(sec)); };
  addAll(data.egypt, 'trend');
  (data.arab || []).forEach((c) => addAll(c && c.trends, 'trend'));
  (data.world || []).forEach((c) => addAll(c && c.trends, 'trend'));
  addAll(data.news, 'news');
  addAll(data.games && data.games.news, 'games');
  addAll(data.gameNews, 'games');
  addAll(data.worldNews, 'worldnews');
  addAll(data.social, 'social');
  addAll(data.facebook, 'facebook');
  addAll(data.matches, 'match');
  return out;
}

// الفحص للدورة: بيحط imgOk على كل عنصر، وبيمسح الصورة الوحشة عشان images.fill يجيب غيرها
async function verifyAll(data, opts) {
  const list = items(data);
  const limit = Math.max(1, (opts && opts.limit) || 90);
  const conc = Math.max(1, (opts && opts.concurrency) || 8);
  const work = list.filter((it) => it.image).slice(0, limit);
  let i = 0;
  let checked = 0;
  let ok = 0;
  async function worker() {
    while (i < work.length) {
      const it = work[i++];
      const up = upgrade(it.image);
      if (up !== it.image) it.image = up;
      const v = await verify(it.image);
      checked++;
      const soft = !v.ok && v.soft === true;
      it.imgOk = !!v.ok || soft;
      it.imgSoft = soft;
      it.imgReason = v.reason || '';
      if (it.imgOk) ok++;
      else {
        it.imgBad = it.image;
        it.image = ''; // بنسيبها فاضية عشان images.fill يجيب صورة الخبر نفسه
        it.imgTries = (it.imgTries || 0) + 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(conc, work.length || 1) }, worker));
  // العناصر اللي معندهاش صورة خالص: مرفوضة لحد ما تجيب صورة
  list.forEach((it) => { if (!it.image && it.imgOk !== true) { it.imgOk = false; it.imgTries = (it.imgTries || 0) + 1; } });

  console.log('[img] تنزيل ' + Math.round(stats.bytes / 1048576 * 10) / 10 + ' ميجا في ' + stats.fetches + ' صورة (الدورة دي)');
  stats.bytes = 0; stats.fetches = 0;
  stats.checked = checked;
  stats.ok = ok;
  stats.bad = checked - ok;
  stats.lastAt = Date.now();
  noteCycle(checked, ok);
  return { checked, ok, bad: checked - ok, total: list.length, level };
}

// عدّادات البوابة: كام خبر مستني تفسير وكام مستني صورة
function countHeld(data) {
  const list = items(data);
  let noSummary = 0;
  let noImage = 0;
  let retrying = 0;
  let ok = 0;
  const reasons = {};
  list.forEach((it) => {
    const hasArt = !!(it.art && String(it.art).trim());
    const hasImg = it.imgOk === true;
    if (hasImg) ok++;
    if (hasArt && !hasImg) noImage++;
    else if (!hasArt && hasImg) noSummary++;
    else if (!hasArt && !hasImg) noImage++; // ولا الاتنين: بيتحسب على الصورة لحد ما التفسير ييجي
    if (!hasImg && (it.imgTries || 0) > 0) retrying++;
    if (!hasImg) {
      // سبب الوقفة بالظبط: مفيش صورة خالص / صورة اترفضت / لسه ما اتفحصتش
      let r;
      if (!it.image) {
        if (it.imgReason) r = it.imgReason;
        else r = (it.imgTries || 0) > 0 ? 'no-image-found' : 'not-checked';
      } else r = 'unverified';
      reasons[r] = (reasons[r] || 0) + 1;
    }
  });
  stats.heldNoSummary = noSummary;
  stats.heldNoImage = noImage;
  stats.retrying = retrying;
  stats.itemsOk = ok;
  stats.total = list.length;
  stats.reasons = reasons;
  return { heldNoSummary: noSummary, heldNoImage: noImage, retrying, ok, total: list.length, reasons };
}

// لو أكتر من نص اللي اتفحص رسب دورتين ورا بعض: الفحص صارم زيادة، فبنخففه خطوة
let strictRounds = 0;
function noteCycle(checked, ok) {
  if (checked < 20) return level;
  const badShare = (checked - ok) / checked;
  if (badShare > 0.5) {
    strictRounds++;
    if (strictRounds >= 2 && level === 'strict') {
      level = 'loose';
      console.warn('[gate] الصور الراسبة أكتر من النص دورتين — تخفيف شرط الحجم (320×180 و8KB)');
    }
  } else {
    strictRounds = 0;
  }
  return level;
}
function state() { return { level, strictRounds, limits: limits() }; }

// قرار سريع من الكاش (لأرشيف بيتعاد نشره): بنقبل بس اللي اتفحص وعدّى
function cachedOk(url) {
  const u = String(url || '').trim();
  for (const lv of ['strict', 'loose']) {
    const hit = cache.get(lv + '|' + u);
    if (hit && (hit.ok || hit.soft) && Date.now() - hit.at < OK_TTL) return true;
  }
  return false;
}

// كاش الفحص بيتحفظ على ريبو الحالة عشان أول دورة بعد أي restart تبقى دافية
// من غير ما نعيد فحص نفس الصور تاني (ده اللي كان بيطوّل البداية الباردة لـ ٧٠ ثانية)
const CACHE_FILE = process.env.IMG_CACHE_FILE || 'imgcache.json';
const CACHE_MAX = 900;

function exportCache() {
  const now = Date.now();
  const rows = [];
  for (const [k, v] of cache.entries()) {
    if (!v || now - v.at > OK_TTL) continue;
    const i = k.indexOf('|');
    rows.push({ l: k.slice(0, i), u: k.slice(i + 1), ok: v.ok ? 1 : 0, r: v.reason || '', w: v.w || 0, h: v.h || 0, b: v.bytes || 0, at: v.at });
  }
  rows.sort((a, b) => b.at - a.at);
  return JSON.stringify({ v: 1, at: now, rows: rows.slice(0, CACHE_MAX) });
}

function importCache(text) {
  let j = null;
  try { j = JSON.parse(text); } catch { return 0; }
  if (!j || !Array.isArray(j.rows)) return 0;
  const now = Date.now();
  let n = 0;
  for (const r of j.rows) {
    if (!r || !r.u || !r.l) continue;
    if (now - (r.at || 0) > OK_TTL) continue;
    cache.set(r.l + '|' + r.u, { at: r.at || now, ok: !!r.ok, reason: r.r || '', w: r.w, h: r.h, bytes: r.b });
    n++;
  }
  return n;
}

module.exports = { verify, verifyAll, countHeld, cachedOk, dims, stats, cache, itemsOf: items, state, noteCycle, upgrade, exportCache, importCache, CACHE_FILE };

