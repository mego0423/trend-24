'use strict';
// السايت ماب من الفهرس المنشور
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { SITE, getJson, siteConfig, send, visibleRec, editorialMap, withEditorial } = require('./_shared');

// ١ يناير ٢٠٢٧: السايت ماب كان بيرجع صفحة واحدة بس (الرئيسية) لما ملفات الأيام
// تفشل في التحميل — raw بتحدد الطلبات الكتير، وPromise.all كان بيرمي كل اليوم
// اللي فشل من غير ما يقول. جوجل كان بياخد النسخة الناقصة دي. بقى: تحميل بهدوء
// (٦ في المرة)، ومحاولتين لكل يوم، ولو لسه فيه يوم ناقص بنرجّع ٥٠٣ بدل ما نعلن
// سايت ماب ناقص — جوجل بيفضل محتفظ بآخر نسخة سليمة.
async function loadDay(day) {
  for (let i = 0; i < 3; i++) {
    const recs = await getJson(day + '.json', 300000, true);
    if (recs) return recs;
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  return null;
}

module.exports = async function handler(req, res) {
  const map = await getJson('index.json', 300000);
  const cfg = await siteConfig();
  // ١ يناير: النص المعروض (بعد تصحيح المحرر في editorial.json) هو اللي بيتقيّم،
  // مش snapshot اليوم — نفس اللي صفحة المقال بقت بتعمله.
  const ed = await editorialMap();
  if (!map) return send(res, 503, 'unavailable', 'text/plain; charset=utf-8', 'no-store');
  const days = {};
  for (const id of Object.keys(map)) (days[map[id]] = days[map[id]] || []).push(id);
  // نفس بوابة الظهور اللي صفحة المقال بتستخدمها (٢٣ ديسمبر).
  // قبل كده كنا بنطرح hiddenPages بس، فالصفحات المخفية بالفلتر أو بـalt
  // كانت تفضل معلنة في السايت ماب وترجع 404.
  const dayRecs = {};
  const keys = Object.keys(days);
  let cursor = 0;
  const worker = async () => {
    while (cursor < keys.length) {
      const d = keys[cursor++];
      const recs = await loadDay(d);
      if (recs) dayRecs[d] = recs;
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, keys.length) }, worker));
  const missing = keys.filter((d) => !dayRecs[d]);
  if (missing.length > 2) {
    console.warn('[sitemap] ' + missing.length + ' day file(s) failed: ' + missing.slice(0, 5).join(','));
    return send(res, 503, 'sitemap temporarily unavailable', 'text/plain; charset=utf-8', 'no-store');
  }
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  out.push('  <url><loc>' + SITE + '/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>');
  for (const p of ['/about', '/privacy', '/cookies', '/terms', '/contact']) out.push('  <url><loc>' + SITE + p + '</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>');
  for (const day of keys.sort().reverse()) {
    const recs = dayRecs[day];
    if (!recs) continue;
    for (const id of days[day]) {
      if (!visibleRec(withEditorial(recs[id], ed, id), cfg, id)) continue;
      out.push('  <url><loc>' + SITE + '/n/' + id + '</loc><lastmod>' + day + '</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>');
    }
  }
  out.push('</urlset>');
  return send(res, 200, out.join('\n'), 'application/xml; charset=utf-8', 'public, s-maxage=300, stale-while-revalidate=3600');
};
