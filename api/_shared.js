'use strict';
// قراءة الأرشيف من ريبو الكود العام على HTTPS — من غير أي توكن
const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
const SITE = String(process.env.SITE_URL || 'https://trend24news.vercel.app').replace(/\/+$/, '');

const cache = new Map();
async function getJson(name, ttlMs, bust) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < (ttlMs || 120000)) return hit.v;
  try {
    const q = bust ? '?v=' + Math.floor(Date.now() / 30000) : '';
    const r = await fetch(RAW + '/' + name + q, { headers: { 'user-agent': 'trend-24' } });
    if (!r.ok) return hit ? hit.v : null;
    const v = await r.json();
    cache.set(name, { at: Date.now(), v });
    return v;
  } catch (e) {
    return hit ? hit.v : null;
  }
}

// إعدادات الموقع المنشورة (التصميم والأقسام والصفحات المخفية) — من غير أي باسورد
async function siteConfig() {
  const store = require('../store');
  const base = store.load();
  const pub = await getJson('site.json', 30000, true);
  if (!pub) return base;
  return Object.assign({}, base, {
    design: Object.assign({}, base.design, pub.design || {}),
    sections: Object.assign({}, base.sections, pub.sections || {}),
    hiddenPages: Array.isArray(pub.hiddenPages) ? pub.hiddenPages : base.hiddenPages,
    hiddenItems: Array.isArray(pub.hiddenItems) ? pub.hiddenItems : base.hiddenItems,
  });
}

function visibleRec(rec, cfg, id) {
  if (!rec) return false;
  if (rec.alt) return false;
  if (((cfg && cfg.hiddenPages) || []).includes(id)) return false;
  const kind = rec.sec === 'games' ? 'gamenews' : rec.sec === 'worldnews' ? 'worldnews' : rec.sec === 'social' ? 'social' : rec.sec === 'facebook' ? 'facebook' : 'news';
  if (((cfg && cfg.hiddenItems) || []).includes(kind + '|' + String(rec.t || '').trim())) return false;
  if (((cfg && cfg.blockedSources) || []).includes(rec.s)) return false;
  const { isExplicit } = require('../filter');
  if (isExplicit(rec.t, (cfg && cfg.blockedWords) || [])) return false;
  if (isExplicit(rec.x, (cfg && cfg.blockedWords) || [])) return false;
  return true;
}

function send(res, code, body, type, cache) {
  res.statusCode = code;
  res.setHeader('content-type', type || 'text/html; charset=utf-8');
  res.setHeader('cache-control', cache || 'public, s-maxage=60, stale-while-revalidate=600');
  res.end(body);
}

module.exports = { RAW, SITE, getJson, siteConfig, send, visibleRec };
