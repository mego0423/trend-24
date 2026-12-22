'use strict';
// السايت ماب من الفهرس المنشور
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { SITE, getJson, siteConfig, send } = require('./_shared');

module.exports = async function handler(req, res) {
  const map = await getJson('index.json', 300000);
  const cfg = await siteConfig();
  const hidden = new Set([].concat(cfg.hiddenPages || [], cfg.hiddenItems || []));
  if (!map) return send(res, 503, 'unavailable', 'text/plain; charset=utf-8', 'no-store');
  const days = {};
  for (const id of Object.keys(map)) (days[map[id]] = days[map[id]] || []).push(id);
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  out.push('  <url><loc>' + SITE + '/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>');
  for (const p of ['/about', '/privacy', '/terms', '/contact']) out.push('  <url><loc>' + SITE + p + '</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>');
  for (const day of Object.keys(days).sort().reverse()) {
    for (const id of days[day]) {
      if (hidden.has(id)) continue;
      out.push('  <url><loc>' + SITE + '/n/' + id + '</loc><lastmod>' + day + '</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>');
    }
  }
  out.push('</urlset>');
  return send(res, 200, out.join('\n'), 'application/xml; charset=utf-8', 'public, s-maxage=300, stale-while-revalidate=3600');
};
