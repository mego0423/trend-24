'use strict';
// صفحة المقال: بتقرأ الأرشيف من ريبو الكود العام على HTTPS، من غير أي توكن
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';

const { renderArticle, renderArticleMissing } = require('../render');
const { siteConfig } = require('./_shared');
const { isExplicit } = require('../filter');

// نفس قواعد الظهور اللي السيرفر القديم كان بيطبقها
function visible(rec, cfg, id) {
  if (!rec) return false;
  if (rec.alt) return false;
  if ((cfg.hiddenPages || []).includes(id)) return false;
  const kind = rec.sec === 'games' ? 'gamenews' : rec.sec === 'worldnews' ? 'worldnews' : rec.sec === 'social' ? 'social' : rec.sec === 'facebook' ? 'facebook' : 'news';
  if ((cfg.hiddenItems || []).includes(kind + '|' + String(rec.t || '').trim())) return false;
  if ((cfg.blockedSources || []).includes(rec.s)) return false;
  if (isExplicit(rec.t, cfg.blockedWords || [])) return false;
  if (isExplicit(rec.x, cfg.blockedWords || [])) return false;
  return true;
}

const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
let idxCache = { at: 0, map: null };

async function getJson(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'trend-24' } });
  if (!r.ok) return null;
  return r.json();
}

async function index() {
  if (idxCache.map && Date.now() - idxCache.at < 120000) return idxCache.map;
  const m = await getJson(RAW + '/index.json');
  if (m) idxCache = { at: Date.now(), map: m };
  return m || idxCache.map || {};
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
  const map = await index();
  const day = map[id];
  if (!day) return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
  const recs = await getJson(RAW + '/' + day + '.json');
  const rec = recs && recs[id];
  if (!rec || !rec.x) return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
  if (!visible(rec, cfg, id)) return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
  const it = { id, title: rec.t, url: rec.u, source: rec.s, image: rec.i, publishedAt: rec.p, section: rec.sec, art: rec.x };
  return send(200, renderArticle(it, cfg), 'public, s-maxage=120, stale-while-revalidate=600');
};
