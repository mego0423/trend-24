'use strict';
// بينشر الأرشيف من ريبو البيانات إلى ريبو الكود (archive/ + index.json) عشان Vercel يقراه من غير توكن.
// المصدر: DATA_DIR أو مجلد محلي. الاستخدام: node publish-archive.js [--dir /path/to/articles]
const fs = require('fs');
const path = require('path');
const store = require('./store');

const OUT = path.join(__dirname, 'archive');
const argDir = (() => { const i = process.argv.indexOf('--dir'); return i > -1 ? process.argv[i + 1] : ''; })();

function days() {
  return fs.readdirSync(OUT).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
}

async function readDay(day, localDir) {
  if (localDir) {
    const p = path.join(localDir, day);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }
  const f = await store.ghGetFile('articles/' + day);
  return f && f.text ? JSON.parse(f.text) : null;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const localDir = argDir || process.env.ARCHIVE_SRC || '';
  let names = [];
  if (localDir) {
    names = fs.readdirSync(localDir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
  } else {
    const list = await store.ghList('articles');
    names = (list || []).map((x) => (typeof x === 'string' ? x : x.name)).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
  }
  if (!names.length) { console.error('مفيش أرشيف'); process.exit(1); }
  const map = {};
  let written = 0;
  for (const name of names) {
    const recs = await readDay(name, localDir);
    if (!recs) continue;
    fs.writeFileSync(path.join(OUT, name), JSON.stringify(recs));
    const day = name.replace(/\.json$/, '');
    for (const id of Object.keys(recs)) map[id] = day;
    written++;
  }
  // تنضيف الأيام اللي برّه النافذة
  for (const f of days()) if (!names.includes(f)) fs.unlinkSync(path.join(OUT, f));
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(map));
  console.log(JSON.stringify({ days: written, ids: Object.keys(map).length, indexKB: Math.round(fs.statSync(path.join(OUT, 'index.json')).size / 1024) }));
})().catch((e) => { console.error('فشل النشر: ' + (e && e.message)); process.exit(1); });
