'use strict';
// قراءة الأرشيف من ريبو الكود العام على HTTPS — من غير أي توكن
const RAW = String(process.env.ARCHIVE_BASE || 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive').replace(/\/+$/, '');
const SITE = String(process.env.SITE_URL || 'https://trend24news.vercel.app').replace(/\/+$/, '');

const cache = new Map();
async function getJson(name, ttlMs) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < (ttlMs || 120000)) return hit.v;
  try {
    const r = await fetch(RAW + '/' + name, { headers: { 'user-agent': 'trend-24' } });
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
  const pub = await getJson('site.json', 120000);
  if (!pub) return base;
  return Object.assign({}, base, {
    design: Object.assign({}, base.design, pub.design || {}),
    sections: Object.assign({}, base.sections, pub.sections || {}),
    hiddenPages: Array.isArray(pub.hiddenPages) ? pub.hiddenPages : base.hiddenPages,
    hiddenItems: Array.isArray(pub.hiddenItems) ? pub.hiddenItems : base.hiddenItems,
  });
}

function send(res, code, body, type, cache) {
  res.statusCode = code;
  res.setHeader('content-type', type || 'text/html; charset=utf-8');
  res.setHeader('cache-control', cache || 'public, s-maxage=60, stale-while-revalidate=600');
  res.end(body);
}

module.exports = { RAW, SITE, getJson, siteConfig, send };
