'use strict';
// لوحة التحكم كدالة Vercel: نفس صفحات admin.js ونفس منطق server.js،
// والفرق إن الحالة بتتقرأ وتتكتب على ريبو البيانات بالتوكن اللي في بيئة المشروع.
//
// لازم متغير بيئة واحد: STATE_TOKEN (توكن كتابة على ريبو البيانات)، مربوط على Production
// في إعدادات مشروع Vercel. اسم الريبو والمسار مكتوبين تحت كقيم افتراضية.
// من غيره الدالة بتشتغل للقراءة بس ومحدش يقدر يدخل — تفشل مقفولة مش مفتوحة.
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
process.env.STATE_REPO = process.env.STATE_REPO || 'mego0423/trend-24-data';
process.env.STATE_PATH = process.env.STATE_PATH || 'config.json';
process.env.STATE_BRANCH = process.env.STATE_BRANCH || 'main';
process.env.SITE_URL = process.env.SITE_URL || 'https://trend24news.vercel.app';

const crypto = require('crypto');
const store = require('../store');
const { loginPage, dashboard } = require('../admin');

const COOKIE = 'ta_admin';
const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function parseForm(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(String(body || ''))) out[k] = v;
  return out;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return new URLSearchParams(req.body).toString();
  if (typeof req.body === 'string') return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function feedData() {
  try {
    const r = await fetch(RAW + '/feed.json?v=' + Math.floor(Date.now() / 30000), { headers: { 'user-agent': 'trend-24' } });
    if (r.ok) return await r.json();
  } catch {}
  return { egypt: [], arab: [], news: [], wiki: [], world: [], worldNews: [] };
}

// فحص الإعدادات قبل أي كتابة: الشكل والمدى. لو رجّع سبب، مفيش كتابة خالص
// والنسخة القديمة على الريبو تفضل زي ما هي.
function validateConfig(c) {
  if (!c || typeof c !== 'object') return 'الإعدادات مش كائن';
  const sec = c.sections;
  if (!sec || typeof sec !== 'object') return 'الأقسام ناقصة';
  for (const k of ['egypt', 'matches', 'arab', 'news', 'games', 'wiki', 'world']) {
    if (typeof sec[k] !== 'boolean') return 'قسم ' + k + ' مش صح';
  }
  for (const k of ['blockedWords', 'blockedSources', 'hiddenItems', 'hiddenPages']) {
    if (!Array.isArray(c[k])) return k + ' مش قايمة';
    if (c[k].some((x) => typeof x !== 'string')) return k + ' فيها حاجة مش نص';
  }
  if (c.sources != null) {
    if (!Array.isArray(c.sources)) return 'المصادر مش قايمة';
    for (const x of c.sources) {
      if (!x || typeof x.url !== 'string' || !/^https?:\/\//.test(x.url)) return 'مصدر من غير لينك';
    }
  }
  const d = c.design || {};
  const n = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (!n(d.scale, 80, 140)) return 'مقاس التصميم بره المدى';
  if (!n(d.radius, 0, 28)) return 'الاستدارة بره المدى';
  if (!['compact', 'normal', 'wide'].includes(String(d.density))) return 'الكثافة مش صح';
  if (!/^#[0-9a-fA-F]{6}$/.test(String(d.accent || ''))) return 'لون مش صح';
  if (!/^#[0-9a-fA-F]{6}$/.test(String(d.accent2 || ''))) return 'لون تاني مش صح';
  if (c.passwordHash != null && typeof c.passwordHash !== 'string') return 'هاش الباسورد مش صح';
  if (c.sessionSecret != null && (typeof c.sessionSecret !== 'string' || c.sessionSecret.length < 16)) return 'سر الجلسة مش صح';
  return '';
}

// محاولات دخول فاشلة: حد بسيط في الذاكرة (الدالة بتعيش دقايق، ومش حماية كاملة)
const fails = new Map();
function tooMany(ip) {
  const f = fails.get(ip);
  if (!f) return false;
  if (Date.now() - f.at > 15 * 60 * 1000) { fails.delete(ip); return false; }
  return f.n >= 8;
}
function noteFail(ip) {
  const f = fails.get(ip) || { n: 0, at: Date.now() };
  f.n++;
  f.at = Date.now();
  fails.set(ip, f);
}

module.exports = async (req, res) => {
  const url = new URL(req.url, 'https://' + (req.headers.host || 'trend24news.vercel.app'));
  const p = String(url.searchParams.get('p') || '').replace(/^\/+|\/+$/g, '');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';

  try {
    await store.hydrate();
  } catch (e) {
    console.error('[admin] hydrate: ' + ((e && e.message) || e));
  }
  const authed = store.validSession(cookies(req)[COOKIE]);

  const send = (status, body, headers) => {
    res.statusCode = status;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    for (const [k, v] of Object.entries(headers || {})) res.setHeader(k, v);
    res.end(body);
  };
  const redirect = (to, headers) => {
    res.statusCode = 303;
    res.setHeader('location', to);
    for (const [k, v] of Object.entries(headers || {})) res.setHeader(k, v);
    res.end('');
  };

  // ---------- GET ----------
  if (req.method === 'GET') {
    if (!authed) return send(200, loginPage(url.searchParams.get('e') === '1' ? 'الباسورد غلط. جرّب تاني.' : ''));
    const flash = url.searchParams.get('ok') || '';
    const data = await feedData();
    const cfg = store.load();
    return send(200, dashboard(data, cfg, store.csrf(), flash));
  }

  // ---------- POST ----------
  const form = parseForm(await readBody(req));

  if (p === 'login') {
    if (tooMany(ip)) return redirect('/admin?e=1');
    if (store.verify(form.password || '')) {
      fails.delete(ip);
      return redirect('/admin?ok=' + encodeURIComponent('أهلاً بيك'), {
        'set-cookie': COOKIE + '=' + encodeURIComponent(store.makeSession()) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + 30 * 24 * 3600,
      });
    }
    noteFail(ip);
    // تأخير ثابت على كل محاولة فاشلة: يخلي التخمين الغبي بطيء
    await new Promise((r) => setTimeout(r, 700));
    return redirect('/admin?e=1');
  }

  if (p === 'logout') {
    return redirect('/admin', { 'set-cookie': COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
  }

  if (p !== 'action') return redirect('/admin');
  if (!authed) return redirect('/admin');
  if (form.csrf !== store.csrf()) return redirect('/admin?ok=' + encodeURIComponent('الطلب مرفوض'));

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
      const u = String(form.url || '').trim();
      if (!/^https?:\/\//.test(u)) { msg = 'اكتب لينك كامل يبدأ بـ http'; break; }
      cfg.sources = cfg.sources || [];
      if (cfg.sources.some((x) => x.url === u)) { msg = 'المصدر ده موجود بالفعل'; break; }
      cfg.sources.push({ name: name || 'مصدر', url: u, addedAt: Date.now() });
      msg = 'اتضاف المصدر: ' + (name || u);
      break;
    }
    case 'del_source':
      cfg.sources = (cfg.sources || []).filter((x) => x.url !== v);
      msg = 'اتشال المصدر';
      break;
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
  const bad = validateConfig(cfg);
  if (bad) {
    // مفيش كتابة: بنرجّع النسخة الصح من الريبو بدل ما نسيب الذاكرة ملوّثة
    try { await store.hydrate(); } catch {}
    return redirect('/admin?ok=' + encodeURIComponent('مرفوض: ' + bad + ' — الإعدادات القديمة زي ما هي'));
  }
  store.save();
  let saved = false;
  try {
    saved = await store.flushNow();
  } catch (e) {
    console.error('[admin] flush: ' + ((e && e.message) || e));
    msg += ' — الحفظ على الريبو فشل';
  }
  if (!saved) msg += ' — الحفظ على الريبو ما اتمش';
  return redirect('/admin?ok=' + encodeURIComponent(msg));
};
