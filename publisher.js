'use strict';
// بينشر الأرشيف والفيد وإعدادات الموقع من ريبو البيانات إلى ريبو الكود،
// عشان Vercel يقراهم من غير توكن. بيحسب بصمة كل ملف ومش بيعمل كوميت لو مفيش تغيير.
const crypto = require('crypto');
const store = require('./store');

const CODE_REPO = process.env.CODE_REPO || 'mego0423/trend-24';
const CODE_TOKEN = process.env.CODE_TOKEN || process.env.STATE_TOKEN || '';
const CODE_BRANCH = process.env.CODE_BRANCH || 'main';
const DRY = String(process.env.CODE_PUBLISH_DRY || '') === '1';
const RAW = 'https://raw.githubusercontent.com/' + CODE_REPO + '/' + CODE_BRANCH + '/archive';
// صفحات التعديل المحرر بتعيش في editorial.json، مش في ملف اليوم.
let EDITORIAL = {};
try { EDITORIAL = require('./editorial.json'); } catch (e) { EDITORIAL = {}; }
let lastEditorialSha = null;

function dayKey(ts) { return new Date(ts || Date.now()).toISOString().slice(0, 10); }
function blobSha(text) {
  const b = Buffer.from(text, 'utf8');
  return crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
}

async function api(path, opts) {
  const r = await fetch('https://api.github.com' + path, Object.assign({
    headers: {
      authorization: 'Bearer ' + CODE_TOKEN,
      accept: 'application/vnd.github+json',
      'user-agent': 'trend-24-publisher',
      'content-type': 'application/json',
    },
  }, opts || {}));
  if (!r.ok) throw new Error('github ' + r.status + ' ' + path + ' ' + (await r.text()).slice(0, 120));
  return r.json();
}

async function rawJson(name) {
  try {
    const r = await fetch(RAW + '/' + name + '?t=' + Date.now(), { headers: { 'user-agent': 'trend-24-publisher' } });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
}

function publicConfig() {
  const cfg = store.load() || {};
  return {
    design: cfg.design || {},
    sections: cfg.sections || {},
    hiddenPages: cfg.hiddenPages || [],
    hiddenItems: cfg.hiddenItems || [],
  };
}

// data = نتيجة الدورة، أو null لو عايزين ننشر الأرشيف بس
async function publish(data, opts) {
  if (!CODE_TOKEN) return { skipped: 'no token' };
  const day = dayKey();
  let todayFile = await store.ghGetFile('articles/' + day + '.json');
  // نص الليل (٢٣ ديسمبر): ملف النهاردة ممكن يبقى لسه مش موجود، لأن المحرك لسه
  // ما كتبش أول صفحة بعد منتصف الليل. زمان كنا بنوقف الدورة كلها ساعتها،
  // فالأرشيف والفيد يتجمدوا لحد ما المحرك يرجع. دلوقت بننشر آخر يوم موجود.
  let srcDay = day;
  if (!todayFile || !todayFile.text) {
    let latest = '';
    try {
      const list = (store.ghList ? await store.ghList('articles') : []) || [];
      for (const f of list) {
        const n = String(typeof f === 'string' ? f : f.name || '').replace(/\.json$/, '');
        if (/^\d{4}-\d{2}-\d{2}$/.test(n) && n > latest) latest = n;
      }
    } catch (e) { console.warn('[publish] list: ' + e.message); }
    if (!latest) return { skipped: 'no archive for ' + day + ' and no earlier day' };
    srcDay = latest;
    todayFile = await store.ghGetFile('articles/' + srcDay + '.json');
    if (!todayFile || !todayFile.text) return { skipped: 'no archive for ' + srcDay };
    console.log('[publish] no file for ' + day + ' yet - publishing ' + srcDay + ' instead');
  }
  const today = todayFile.text;
  const ids = Object.keys(JSON.parse(today));

  const prevIndex = (await rawJson('index.json')) || {};
  const index = Object.assign({}, prevIndex);
  for (const id of ids) index[id] = srcDay;

  const head = await api('/repos/' + CODE_REPO + '/commits/' + CODE_BRANCH);
  const tree = await api('/repos/' + CODE_REPO + '/git/trees/' + head.commit.tree.sha + '?recursive=1');
  const existing = new Map((tree.tree || []).map((x) => [x.path, x.sha]));

  const files = {};
  files['archive/' + srcDay + '.json'] = today;
  // أي يوم اتغير (تعديل محرر على صفحة قديمة مثلاً) لازم يتنشر هو كمان،
  // مش يوم النهاردة بس. من غير كده الصفحة القديمة تفضل بنصها القديم على Vercel.
  const extra = new Set((opts && opts.extraDays) || []);
  // وبنعرف "اتغير" من بصمة الملف نفسه، مش من قايمة اللي عدّله:
  // بصمة articles/<day>.json في ريبو البيانات مقابل بصمة archive/<day>.json هنا.
  // أي بايت اتغير في اليوم (نص، صورة، ترتيب) بيتنشر في نفس الدورة، مهما كان اللي كتبه.
  const shaChanged = [];
  let listed = null;
  if (store.ghList) {
    try {
      listed = await store.ghList('articles');
    } catch (e) { console.warn('[publish] list: ' + e.message); }
  }
  for (const f of listed || []) {
    const n = String(typeof f === 'string' ? f : f.name || '').replace(/\.json$/, '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n) || n === srcDay) continue;
    if (opts && opts.full) { extra.add(n); continue; }
    const want = f && f.sha;
    if (want && want !== existing.get('archive/' + n + '.json')) { extra.add(n); shaChanged.push(n); }
  }
  // تريجر تالت: editorial.json نفسه (٢٢ ديسمبر).
  // التصحيح بيتطبق في ذاكرة المحرك لما بيكتب ملف اليوم، ومش مضمون إن الملف ده
  // يتكتب في نفس الدورة — فبصمة اليوم ممكن تفضل زي ما هي والصفحة تفضل بنصها القديم.
  // فبنقارن بصمة editorial.json في ريبو الكود كل دورة، وأول ما تتغير
  // بنعيد نشر كل يوم فيه صفحة معدّلة.
  const edSha = existing.get('editorial.json');
  let edDays = [];
  if (edSha && edSha !== lastEditorialSha) {
    for (const id of Object.keys(EDITORIAL || {})) {
      const d = String(prevIndex[id] || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d !== srcDay) extra.add(d);
    }
    edDays = [...extra];
    lastEditorialSha = edSha;
    if (edDays.length) console.log('[publish] editorial sha changed: republishing ' + edDays.length + ' day(s)');
  }
  const publishedDays = [];
  for (const d of extra) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || d === srcDay) continue;
    try {
      const got = await store.ghGetFile('articles/' + d + '.json');
      if (got && got.text) { files['archive/' + d + '.json'] = got.text; publishedDays.push(d); }
    } catch (e) { console.warn('[publish] day ' + d + ': ' + e.message); }
    await new Promise((r) => setTimeout(r, 150)); // بالترتيب وبهدوء: raw بتحدد الطلبات الكتير
  }
  files['archive/index.json'] = JSON.stringify(index);
  files['archive/site.json'] = JSON.stringify(publicConfig());
  if (data) files['archive/feed.json'] = JSON.stringify(data);

  const changed = Object.keys(files).filter((p) => existing.get(p) !== blobSha(files[p]));
  if (!changed.length) return { skipped: 'no change', srcDay, editorialDays: edDays.length, head: head.sha };
  if (DRY) return { dry: true, wouldChange: changed, head: head.sha };

  const entries = [];
  for (const p of changed) {
    const blob = await api('/repos/' + CODE_REPO + '/git/blobs', {
      method: 'POST',
      body: JSON.stringify({ content: Buffer.from(files[p], 'utf8').toString('base64'), encoding: 'base64' }),
    });
    entries.push({ path: p, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await api('/repos/' + CODE_REPO + '/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: head.commit.tree.sha, tree: entries }),
  });
  const commit = await api('/repos/' + CODE_REPO + '/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message: 'archive ' + day + ' ' + new Date().toISOString().slice(11, 19) + 'Z', tree: newTree.sha, parents: [head.sha] }),
  });
  await api('/repos/' + CODE_REPO + '/git/refs/heads/' + CODE_BRANCH, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha }),
  });
  return { commit: commit.sha, changed, srcDay, editorialDays: edDays.length, days: publishedDays.length, daysChanged: changed.filter((x) => /^archive\/\d{4}-\d{2}-\d{2}\.json$/.test(x)).length, shaChanged: shaChanged.length, shaDays: shaChanged.slice(0, 5) };
}

module.exports = { publish, publicConfig };

if (require.main === module) {
  publish(null).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error('publish failed: ' + e.message); process.exit(1); });
}
