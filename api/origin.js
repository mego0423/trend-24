'use strict';
// بوابة فيرسل: بترجع صفحات الموقع الحقيقية (المقالات والصفحات الثابتة والسايت ماب والـ feed)
// من مصدرها اللي فيه البيانات، وبتخلي فيرسل يخزّنها عند الحافة (edge) عشان القارئ
// ما يستناش المصدر لو كان نايم: بيتقدّم له آخر نسخة مخزّنة، والتحديث بيحصل في الخلفية.
//
// الترتيب: نسخة مخزّنة في الذاكرة (لو نفس النسخة صاحية) → المصدر → لو المصدر وقع
// بنرجّع آخر نسخة عندنا، ولو مفيش خالص بنرجّع صفحة تحميل 200 (عمر القارئ ما يشوف خطأ).

const origin = () => process.env.ORIGIN_URL || 'https://trend-24.onrender.com';
const FRESH = 600; // ثانية: الصفحة تتحدّث في الخلفية بعد كده
const STALE = 86400; // ثانية: تفضل تخدم من الكاش لحد يوم كامل لو المصدر وقع
const MEM_MAX = 60; // أقصى عدد صفحات محفوظة في ذاكرة النسخة الواحدة

const mem = new Map(); // path -> { at, body, ct, status }

function remember(p, body, ct, status) {
  mem.set(p, { at: Date.now(), body, ct, status });
  if (mem.size > MEM_MAX) {
    // بنشيل أقدم واحد
    let oldestKey = null;
    let oldest = Infinity;
    for (const [k, v] of mem.entries()) if (v.at < oldest) { oldest = v.at; oldestKey = k; }
    if (oldestKey) mem.delete(oldestKey);
  }
}

function loadingPage() {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ترند ٢٤ | Trend 24</title>
<meta http-equiv="refresh" content="5">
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
  p = p.replace(/^\/+/, '/');

  const sendCached = (rec, tag) => {
    res.statusCode = rec.status || 200;
    res.setHeader('content-type', rec.ct || 'text/html; charset=utf-8');
    // الكاش الطويل ده هو اللي بيخلي القارئ ما يحسّش بنوم المصدر
    res.setHeader('cache-control', 'public, s-maxage=' + FRESH + ', stale-while-revalidate=' + STALE + ', stale-if-error=' + STALE);
    res.setHeader('x-trend24-source', tag);
    res.end(rec.body);
  };

  try {
    const r = await fetch(origin() + p, {
      headers: { 'user-agent': 'Trend24-Vercel/1.0 (+https://trend24news.vercel.app)', 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(20000),
      redirect: 'follow',
    });
    const body = await r.text();
    const ct = r.headers.get('content-type') || 'text/html; charset=utf-8';
    // صفحة التحميل من المصدر (سيرفر لسه صاحي) مش بنخزّنها: بنخدم اللي عندنا أحسن
    const isLoadingPage = /بنجهّز الصفحة|بنجمع الترند/.test(body) && body.length < 4000;
    if (r.ok && !isLoadingPage) {
      remember(p, body, ct, 200);
      return sendCached({ body, ct, status: 200 }, 'origin');
    }
    if (r.ok && isLoadingPage && mem.has(p)) return sendCached(mem.get(p), 'memory-stale');
    res.statusCode = r.status === 404 ? 404 : 200;
    res.setHeader('content-type', ct);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-trend24-source', 'origin-' + r.status);
    res.end(body);
  } catch (e) {
    // المصدر وقع: آخر نسخة عندنا، ولو مفيش، صفحة تحميل من غير كاش
    if (mem.has(p)) return sendCached(mem.get(p), 'memory-fallback');
    res.statusCode = 200;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-trend24-source', 'loading');
    res.end(loadingPage());
  }
};
