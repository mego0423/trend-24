'use strict';
// صفحة المقال: بتقرأ الأرشيف من ريبو الكود العام على HTTPS، من غير أي توكن
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';

const { renderArticle, renderArticleMissing } = require('../render');
const { siteConfig, visibleRec: visible } = require('./_shared');


const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
let idxCache = { at: 0, map: null };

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
  const recs = await getJson(RAW + '/' + day + '.json', true); // كسر كاش raw على ملف اليوم كمان
  const rec = recs && recs[id];
  if (!rec || !rec.x) return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
  if (!visible(rec, cfg, id)) return send(404, renderArticleMissing(cfg), 'public, s-maxage=60');
  const it = { id, title: rec.t, url: rec.u, source: rec.s, image: rec.i, publishedAt: rec.p, section: rec.sec, art: rec.x };
  return send(200, renderArticle(it, cfg), 'public, s-maxage=120, stale-while-revalidate=600');
};
