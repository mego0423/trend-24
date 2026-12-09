'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'config.json');
const PW_FILE = path.join(DIR, 'ADMIN-PASSWORD.txt');

const DEFAULTS = {
  sections: { egypt: true, arab: true, news: true, games: true, wiki: true, world: true },
  hiddenItems: [],
  blockedWords: [],
  blockedSources: [],
  passwordHash: null,
  salt: null,
  sessionSecret: crypto.randomBytes(32).toString('hex'),
  createdAt: Date.now(),
};

let cfg = null;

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
  return cfg;
}

function hash(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 64).toString('hex');
}

// بيعمل باسورد أول مرة بس، وبيحفظه في ملف جوه data/
function ensurePassword() {
  const c = load();
  if (process.env.ADMIN_PASSWORD) {
    if (!c.passwordHash || !verify(process.env.ADMIN_PASSWORD)) {
      c.salt = crypto.randomBytes(16).toString('hex');
      c.passwordHash = hash(process.env.ADMIN_PASSWORD, c.salt);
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

module.exports = { load, save, ensurePassword, verify, setPassword, makeSession, validSession, csrf, DIR, FILE };
