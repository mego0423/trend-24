'use strict';
// بوابة فيرسل: بترجع صفحات الموقع الحقيقية (المقالات والصفحات الثابتة والسايت ماب)
// من مصدرها اللي فيه البيانات، عشان كل لينك /n/<id> يرد 200 بمحتواه بدل 404.
// لو المصدر مش راضي، بترجع صفحة تحميل 200 — عمرها ما ترجع خطأ لجوجل.

const ORIGIN = process.env.ORIGIN_URL || 'https://trend-24.onrender.com';

function loadingPage() {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ترند ٢٤ | Trend 24</title>
<meta http-equiv="refresh" content="3">
<style>body{background:#fff;color:#111;font-family:Tahoma,sans-serif;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;text-align:center}
h1{font-size:24px;margin:0 0 8px}b{color:#d32f2f}p{color:#555;font-size:14px;margin:6px 0}a{color:#d32f2f}</style>
</head><body><div><h1><b>ترند ٢٤</b> | Trend 24</h1>
<p>بنجهّز الصفحة دلوقت، ثانية وهتلاقيها جاهزة.</p>
<p><a href="/">اضغط هنا لو الصفحة مفتحتش لوحدها</a></p></div></body></html>`;
}

module.exports = async (req, res) => {
  const q = req.query || {};
  let p = String(q.p || '');
  if (!p.startsWith('/')) p = '/' + p;
  if (/^\/\//.test(p)) p = p.replace(/^\/+/, '/');
  const url = ORIGIN + p;
  try {
    const r = await fetch(url, {
      headers: { 'user-agent': 'Trend24-Vercel/1.0 (+https://trend24news.vercel.app)', 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(25000),
      redirect: 'follow',
    });
    const body = await r.text();
    const ct = r.headers.get('content-type') || 'text/html; charset=utf-8';
    res.statusCode = r.status;
    res.setHeader('content-type', ct);
    res.setHeader('cache-control', r.status === 200 ? 'public, max-age=180, s-maxage=300' : 'no-store');
    res.end(body);
  } catch (e) {
    res.statusCode = 200;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(loadingPage());
  }
};
