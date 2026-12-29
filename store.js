'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 24 Dec: every GitHub request gets a deadline. Without one, a single hung
// call holds the whole cycle (and the archive load) open.
// 28 Dec: 8s was too tight — publishing died on `aborted due to timeout` at 13:11Z
// and the archive stayed unpublished for 70+ minutes. 30s by default now.
const GH_TIMEOUT_MS = Math.max(2000, Number(process.env.GH_TIMEOUT_MS || 30000));

const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'config.json');
const PW_FILE = path.join(DIR, 'ADMIN-PASSWORD.txt');

const DEFAULTS = {
  sections: { egypt: true, matches: true, arab: true, news: true, social: true, games: true, wiki: true, world: true },
  hiddenItems: [],
  // صفحات موقوفة (مش محذوفة): بتتخفي من الجمهور لحد ما تتصلح. الإرجاع = شيل الـid من القايمة
  hiddenPages: [],
  blockedWords: [],
  blockedSources: [],
  sources: [],
  design: { scale: 100, density: 'normal', accent: '#e11d2e', accent2: '#f97316', radius: 16 },
  passwordHash: null,
  salt: null,
  sessionSecret: crypto.randomBytes(32).toString('hex'),
  createdAt: Date.now(),
};

let cfg = null;

// ---------- حفظ الإعدادات على GitHub (عشان تفضل بعد أي restart) ----------
const GH = {
  repo: process.env.STATE_REPO || '',
  token: process.env.STATE_TOKEN || '',
  branch: process.env.STATE_BRANCH || 'main',
  path: process.env.STATE_PATH || 'config.json',
};
let ghSha = null;
let pushTimer = null;
let hydrated = false;      // مفيش رفع على GitHub قبل ما نقرأ النسخة المحفوظة
let hydrateRetry = null;
const ghReady = () => !!(GH.repo && GH.token);
const durable = () => ({ configured: ghReady(), hydrated });

async function ghGet() {
  const r = await fetch('https://api.github.com/repos/' + GH.repo + '/contents/' + GH.path + '?ref=' + GH.branch, {
    headers: { authorization: 'Bearer ' + GH.token, accept: 'application/vnd.github+json', 'user-agent': 'trend-24' },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('github get ' + r.status);
  const j = await r.json();
  ghSha = j.sha;
  return Buffer.from(String(j.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
}

// عدّاد تعارضات الكتابة (٢٣ ديسمبر): بيتعرض في /health، عشان اللي بره المحرك
// (مش اللي قاعد على الكونسول) يقدر يشوف مين الكاتب التاني. total من آخر قومة،
// و last فيه المسار والوقت والبصمتين.
// ٢٣ ديسمبر: في نوعين مختلفين من 409، ولازم يتعدّوا لوحدهم.
// content = الملف نفسه اتغير فعلاً (كاتب تاني كتب محتوى مختلف) — ده اللي الدمج بيعالجه.
// branch  = الملف زي ما هو (نفس البصمة اللي بعتناها) وبرضه اترفض، لأن حاجة تانية
//           حرّكت رأس الفرع في نفس اللحظة (PUT متوازي على مسار تاني).
// again   = 409 تاني بعد إعادة المحاولة.
const ghConflicts = { total: 0, content: 0, branch: 0, again: 0, last: null };
function noteConflict(p, mine, theirs, kind) {
  const k = kind || 'content';
  ghConflicts.total++;
  if (k === 'branch') ghConflicts.branch++;
  else if (k === 'again') ghConflicts.again++;
  else ghConflicts.content++;
  ghConflicts.last = { path: String(p || ''), at: Date.now(), kind: k, mine: String(mine || ''), theirs: String(theirs || '') };
}

async function ghPut(json) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const body = { message: 'config ' + new Date().toISOString(), content: Buffer.from(json).toString('base64'), branch: GH.branch };
    if (ghSha) body.sha = ghSha;
    const r = await fetch('https://api.github.com/repos/' + GH.repo + '/contents/' + GH.path, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + GH.token, accept: 'application/vnd.github+json', 'user-agent': 'trend-24', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
    });
    if (r.ok) {
      const j = await r.json();
      if (j && j.content) ghSha = j.content.sha;
      return true;
    }
    const errText = (await r.text()).slice(0, 200);
    // نفس علاج ghPutFile، من غير دمج: config.json كائن واحد مش خريطة سجلات
    if (r.status === 409 && attempt === 0) {
      const mine = ghSha;
      try { await ghGet(); } catch (e) { console.warn('[gh] re-read ' + GH.path + ': ' + e.message); }
      noteConflict(GH.path, mine, ghSha, ghSha && mine && ghSha === mine ? 'branch' : 'content');
      console.warn('[gh] 409 ' + GH.path + ': كنا بنكتب على ' + (mine || '(جديد)') + ' والملف بقى على ' + (ghSha || '؟') + ' — محاولة تانية');
      await new Promise((res) => setTimeout(res, 150 + Math.floor(Math.random() * 250)));
      continue;
    }
    if (r.status === 409) noteConflict(GH.path, ghSha, '(409 تاني)', 'again');
    throw new Error('github put ' + r.status + ' ' + errText);
  }
  throw new Error('github put 409 مرتين: ' + GH.path);
}

// ---------- قراءة/كتابة أي ملف في نفس الريبو (أرشيف صفحات الأخبار) ----------
async function ghList(dir) {
  if (!ghReady()) return [];
  const r = await fetch('https://api.github.com/repos/' + GH.repo + '/contents/' + dir + '?ref=' + GH.branch, {
    headers: { authorization: 'Bearer ' + GH.token, accept: 'application/vnd.github+json', 'user-agent': 'trend-24' },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
  });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('github list ' + r.status);
  const j = await r.json();
  return Array.isArray(j) ? j.map((x) => ({ name: x.name, path: x.path, sha: x.sha, size: x.size })) : [];
}

const fileShas = new Map();

async function ghGetFile(p) {
  if (!ghReady()) return null;
  const r = await fetch('https://api.github.com/repos/' + GH.repo + '/contents/' + p + '?ref=' + GH.branch, {
    headers: { authorization: 'Bearer ' + GH.token, accept: 'application/vnd.github+json', 'user-agent': 'trend-24' },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('github get ' + r.status);
  const j = await r.json();
  if (j && j.sha) fileShas.set(p, j.sha);
  return { text: Buffer.from(String(j.content || '').replace(/\n/g, ''), 'base64').toString('utf8'), sha: j.sha };
}

// دمج سجلات يوم واحد عند تعارض الكتابة (٢٣ ديسمبر): اتحاد بالـid، والأحدث at بيفوز.
// من غير الدمج، إعادة المحاولة كانت هتكتب نسختنا فوق نسخة الكاتب التاني وتلغي
// تصحيح محرر اتعمل في نفس اللحظة.
function mergeRecordJson(oursText, theirsText) {
  const parse = (t) => { try { const o = JSON.parse(t); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; } };
  const ours = parse(oursText);
  const theirs = parse(theirsText);
  if (!ours || !theirs) return null;
  const out = Object.assign({}, theirs);
  for (const id of Object.keys(ours)) {
    const mine = ours[id];
    const other = out[id];
    if (!other) { out[id] = mine; continue; }
    const a = Number((mine && mine.at) || 0);
    const b = Number((other && other.at) || 0);
    if (a >= b) out[id] = mine;
  }
  return JSON.stringify(out);
}

async function ghPutFile(p, text, message, opts) {
  if (!ghReady()) throw new Error('github: مش متظبط');
  if (!fileShas.has(p)) {
    try { await ghGetFile(p); } catch {}
  }
  let out = String(text);
  for (let attempt = 0; attempt < 2; attempt++) {
    const body = { message: message || ('articles ' + new Date().toISOString()), content: Buffer.from(out).toString('base64'), branch: GH.branch };
    const sha = fileShas.get(p);
    if (sha) body.sha = sha;
    const r = await fetch('https://api.github.com/repos/' + GH.repo + '/contents/' + p, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + GH.token, accept: 'application/vnd.github+json', 'user-agent': 'trend-24', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      // ٢٩ ديسمبر: الملفات الكبيرة (كاش الصور) كانت بتضرب المهلة الافتراضية،
      // فالكاتب يقدر يطلب مهلة أطول للنداء الواحد من غير ما يتغير الافتراضي.
      signal: AbortSignal.timeout((opts && opts.timeoutMs) || GH_TIMEOUT_MS),
    });
    if (r.ok) {
      const j = await r.json();
      if (j && j.content && j.content.sha) fileShas.set(p, j.content.sha);
      return { ok: true, text: out, merged: attempt > 0 };
    }
    const errText = (await r.text()).slice(0, 200);
    // 409 = حد تاني كتب الملف بعد آخر قراءة عندنا. بنقرا البصمة الحالية، بندمج
    // (لو الكاتب طلب دمج سجلات)، بنستنى شوية عشوائي، وبنحاول مرة واحدة بس.
    if (r.status === 409 && attempt === 0) {
      let remote = null;
      try { remote = await ghGetFile(p); } catch (e) { console.warn('[gh] re-read ' + p + ': ' + e.message); }
      const theirsSha = (remote && remote.sha) || '';
      noteConflict(p, sha, theirsSha, theirsSha && sha && theirsSha === sha ? 'branch' : 'content');
      console.warn('[gh] 409 ' + p + ': كنا بنكتب على ' + (sha || '(جديد)') + ' والملف بقى على ' + ((remote && remote.sha) || '؟') + ' — محاولة تانية' + (opts && opts.merge ? ' بعد الدمج' : ''));
      if (opts && opts.merge && remote && remote.text) {
        const merged = mergeRecordJson(out, remote.text);
        if (merged) out = merged;
      }
      await new Promise((res) => setTimeout(res, 150 + Math.floor(Math.random() * 250)));
      continue;
    }
    if (r.status === 409) noteConflict(p, sha, '(409 تاني)', 'again');
    throw new Error('github put ' + r.status + ' ' + errText);
  }
  throw new Error('github put 409 مرتين: ' + p);
}

function schedulePush() {
  if (!ghReady()) return;
  if (!hydrated) { console.warn('[state] مش هرفع على GitHub قبل ما أقرأ النسخة المحفوظة أول'); return; }
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    ghPut(JSON.stringify(cfg, null, 2)).catch((e) => console.error('[state] ' + e.message));
  }, 700);
}

async function hydrate() {
  if (!ghReady()) { hydrated = true; return false; }
  try {
    const txt = await ghGet();
    if (!txt) { await ghPut(JSON.stringify(load(), null, 2)); return true; }
    const remote = JSON.parse(txt);
    cfg = Object.assign({}, DEFAULTS, remote);
    cfg.sections = Object.assign({}, DEFAULTS.sections, cfg.sections || {});
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
    hydrated = true;
    if (hydrateRetry) { clearInterval(hydrateRetry); hydrateRetry = null; }
    console.log('[state] اتقرأت الإعدادات من GitHub');
    return true;
  } catch (e) {
    console.error('[state] ' + e.message + ' — مش هرفع نسخة محلية على GitHub لحد ما القراءة تنجح');
    if (!hydrateRetry) hydrateRetry = setInterval(() => { hydrate().catch(() => {}); }, 30000);
    return false;
  }
}

function load() {
  if (cfg) return cfg;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    cfg = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(FILE, 'utf8')));
    cfg.sections = Object.assign({}, DEFAULTS.sections, cfg.sections || {});
  } catch {
    cfg = Object.assign({}, DEFAULTS, { sessionSecret: crypto.randomBytes(32).toString('hex') });
    save();
  }
  return cfg;
}

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, FILE);
  schedulePush();
  return cfg;
}

function hash(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 64).toString('hex');
}

// بيعمل باسورد أول مرة بس، وبيحفظه في ملف جوه data/
function ensurePassword() {
  const c = load();
  if (process.env.ADMIN_PASSWORD) {
    const envPw = String(process.env.ADMIN_PASSWORD).trim();
    if (!c.passwordHash || !verify(envPw)) {
      c.salt = crypto.randomBytes(16).toString('hex');
      c.passwordHash = hash(envPw, c.salt);
      save();
    }
    return null;
  }
  if (c.passwordHash) return null;
  const pw = 'trend-' + crypto.randomBytes(4).toString('hex');
  c.salt = crypto.randomBytes(16).toString('hex');
  c.passwordHash = hash(pw, c.salt);
  save();
  try {
    fs.writeFileSync(PW_FILE, pw + '\n', { mode: 0o600 });
  } catch {}
  console.log('[admin] باسورد لوحة التحكم: ' + pw + '  (اتحفظ كمان في ' + PW_FILE + ') — غيّره من الصفحة بعد أول دخول، أو حدد ADMIN_PASSWORD في إعدادات الاستضافة.');
  return pw;
}

function verify(pw) {
  const c = load();
  if (!c.passwordHash || !c.salt) return false;
  const h = Buffer.from(hash(pw, c.salt), 'hex');
  const want = Buffer.from(c.passwordHash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}

function setPassword(pw) {
  const c = load();
  c.salt = crypto.randomBytes(16).toString('hex');
  c.passwordHash = hash(pw, c.salt);
  save();
  try { fs.unlinkSync(PW_FILE); } catch {}
}

const DAY = 86400000;

function sign(payload) {
  const c = load();
  return crypto.createHmac('sha256', c.sessionSecret).update(payload).digest('base64url');
}

function makeSession() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 30 * DAY })).toString('base64url');
  return payload + '.' + sign(payload);
}

function validSession(token) {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const want = sign(payload);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
  try {
    const j = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return j.exp > Date.now();
  } catch { return false; }
}

function csrf() { return sign('csrf').slice(0, 32); }

// رفع فوري ومتزامن: السيرفر بيستخدم schedulePush (مؤقت)، لكن دالة Vercel بتخلص
// والرد بيرجع فالمؤقت بيتقتل. اللوحة على Vercel لازم تستنى الرفع قبل ما ترد.
async function flushNow() {
  if (!ghReady() || !hydrated) return false;
  clearTimeout(pushTimer);
  await ghPut(JSON.stringify(cfg, null, 2));
  return true;
}

module.exports = { load, save, ensurePassword, verify, setPassword, makeSession, validSession, csrf, hydrate, durable, DIR, FILE, ghList, ghGetFile, ghGet, ghPutFile, ghPut, flushNow, conflicts: () => ({ total: ghConflicts.total, content: ghConflicts.content, branch: ghConflicts.branch, again: ghConflicts.again, last: ghConflicts.last }) };
