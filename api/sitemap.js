'use strict';
// السايت ماب من الفهرس المنشور
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { SITE, getJson, siteConfig, send, visibleRec } = require('./_shared');

module.exports = async function handler(req, res) {
  const map = await getJson('index.json', 300000);
  const cfg = await siteConfig();
  if (!map) return send(res, 503, 'unavailable', 'text/plain; charset=utf-8', 'no-store');
  const days = {};
  for (const id of Object.keys(map)) (days[map[id]] = days[map[id]] || []).push(id);
  // نفس بوابة الظهور اللي صفحة المقال بتستخدمها (٢٣ ديسمبر).
  // قبل كده كنا بنطرح hiddenPages بس، فالصفحات المخفية بالفلتر أو بـalt
  // كانت تفضل معلنة في السايت ماب وترجع 404.
  const dayRecs = {};
  await Promise.all(Object.keys(days).map(async (d) => {
    const recs = await getJson(d + '.json', 300000);
    if (recs) dayRecs[d] = recs;
  }));
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  out.push('  <url><loc>' + SITE + '/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>');
  for (const p of ['/about', '/privacy', '/cookies', '/terms', '/contact']) out.push('  <url><loc>' + SITE + p + '</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>');
  for (const day of Object.keys(days).sort().reverse()) {
    // لو ملف اليوم نفسه فشل تحميله، بنسقط صفحات اليوم ده بدل ما نعلن
    // صفحة مش متأكدين إنها ظاهرة.
    const recs = dayRecs[day];
    if (!recs) continue;
    for (const id of days[day]) {
      if (!visibleRec(recs[id], cfg, id)) continue;
      out.push('  <url><loc>' + SITE + '/n/' + id + '</loc><lastmod>' + day + '</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>');
    }
  }
  out.push('</urlset>');
  return send(res, 200, out.join('\n'), 'application/xml; charset=utf-8', 'public, s-maxage=300, stale-while-revalidate=3600');
};
