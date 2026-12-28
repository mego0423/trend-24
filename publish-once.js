'use strict';
// نشر مرة واحدة من GitHub Actions.
// ٢٨ ديسمبر: api.github.com بقى بيضرب مهلة من Render باستمرار، فالنشر اتوقف ساعتين.
// الملف ده بيستخدم نفس publisher.publish بالظبط — مفيش أي تغيير في منطق النشر.
// اللي بيعمله زيادة: بوّابة الـ٣٠ دقيقة (لو آخر كوميت أرشيف لسه جديد، بيخرج).
const fs = require('fs');
const publisher = require('./publisher');

const REPO = process.env.CODE_REPO || 'mego0423/trend-24';
const TOKEN = process.env.CODE_TOKEN || process.env.STATE_TOKEN || '';
const EVERY_MIN = Math.max(5, Number(process.env.PUBLISH_EVERY_MIN || 30));

async function gh(path) {
  const r = await fetch('https://api.github.com' + path, {
    headers: {
      authorization: 'Bearer ' + TOKEN,
      accept: 'application/vnd.github+json',
      'user-agent': 'trend-24-publish-once',
    },
  });
  if (!r.ok) throw new Error('github ' + r.status + ' ' + path + ' ' + (await r.text()).slice(0, 120));
  return r.json();
}

async function main() {
  if (!TOKEN) { console.error('[publish-once] مفيش توكن'); process.exit(1); }
  // ٢٨ ديسمبر: الفيد بيتقرا من الريبو نفسه (main) مش من نسخة الشيك أوت المحلية —
  // النسخة المحلية كانت قديمة، وكوميت 9ebbc24 نشرها ووقّع الفيد (egypt من ٥ لـ٢).
  let data = null;
  try {
    const fr = await fetch('https://raw.githubusercontent.com/' + REPO + '/main/archive/feed.json?t=' + Date.now(), {
      headers: { 'user-agent': 'trend-24-publish-once' },
    });
    if (fr.ok) data = await fr.json();
  } catch (e) { data = null; }
  if (!data) {
    try { data = JSON.parse(fs.readFileSync('archive/feed.json', 'utf8')); } catch (e) { data = null; }
  }
  if (!data) {
    console.error('[publish-once] مفيش فيد (لا من الريبو ولا محلي)');
    process.exit(1);
  }
  // بوّابة الحصة: نفس فكرة PUBLISH_MINUTES، بس هنا لأن كل تشغيل عملية جديدة
  const ac = await gh('/repos/' + REPO + '/commits?path=archive&per_page=1');
  const lastAt = Date.parse((ac && ac[0] && ac[0].commit && ac[0].commit.author && ac[0].commit.author.date) || '') || 0;
  const ageMin = lastAt ? Math.round((Date.now() - lastAt) / 60000) : 999;
  if (ageMin < EVERY_MIN) {
    console.log('[publish-once] skipped: آخر كوميت أرشيف عمره ' + ageMin + ' دقيقة (الحد ' + EVERY_MIN + ')');
    return;
  }
  // ٢٨ ديسمبر: تطبيق نصوص المحرر على ملفات الأيام قبل النشر — بنفس دالة المحرك
  // (summary.applyEditorialNow) عشان النتيجة تبقى زي ما المحرك بيعمل بالظبط.
  try {
    const S = require('./summary');
    const applied = await S.applyEditorialNow();
    console.log('[publish-once] editorial applied: ' + applied);
  } catch (e) {
    console.error('[publish-once] تطبيق المحرر فشل: ' + String((e && e.message) || e));
  }
  const r = await publisher.publish(data, { extraDays: [] });
  console.log('[publish-once] ' + JSON.stringify(r));
}

main().catch((e) => {
  console.error('[publish-once] فشل: ' + String((e && e.message) || e));
  process.exit(1);
});
