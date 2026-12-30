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
// 23 ديسمبر: حصة Vercel (100 نشر في اليوم على مستوى الحساب كله) كانت بتخلص من
// كوميتات الأرشيف كل 10 دقايق. الكوميت نفسه هو النشر — القارئ على Vercel بيقرا
// raw من الريبو، مش من النشر — فالنشر اللي بيتعمل على كل كوميت بيتحرق على الفاضي.
// فبقينا بنجمّع الكوميتات كل PUBLISH_MINUTES. اللي بينزل فورًا استثناء:
// تصحيح محرر (تاريخ كوميت editorial.json أحدث من آخر كوميت أرشيف) وتغيير في
// اللوحة بيغيّر site.json. أي قومة جديدة مش استثناء: بنقرا آخر كوميت أرشيف من
// head فالحصة بتكمل زي ما هي بعد أي restart.
const PUB_MIN = Number(process.env.PUBLISH_MINUTES || 30);
// مدة الانتظار قبل إعادة قراءة ملف اليوم عند تصحيح محرر (بتتظبط في الاختبارات)
const ED_WAIT_MS = Number(process.env.PUBLISH_ED_WAIT_MS === undefined ? 25000 : process.env.PUBLISH_ED_WAIT_MS);
// ٢٥ ديسمبر: المحرك بيكتب ملف اليوم في دورته (كل ١٠ دقايق)، فممكن النشرة تسبق
// الكتابة بثواني (حصل فعلاً: النشرة 05:44:51 والكتابة 05:45:09). فبعد الانتظار
// الأول بنحاول قراءة تانية بعد دقيقة، ولو النص اتغير بننشر في نفس النشرة.
const ED_RETRY_MS = Number(process.env.PUBLISH_ED_RETRY_MS === undefined ? 60000 : process.env.PUBLISH_ED_RETRY_MS);
const PUB_MS = Math.max(0, PUB_MIN) * 60000;
let lastCommitAt = 0;
// صفحات التعديل المحرر بتعيش في editorial.json، مش في ملف اليوم.
let EDITORIAL = {};
try { EDITORIAL = require('./editorial.json'); } catch (e) { EDITORIAL = {}; }
let lastEditorialSha = null;

function dayKey(ts) { return new Date(ts || Date.now()).toISOString().slice(0, 10); }
function blobSha(text) {
  const b = Buffer.from(text, 'utf8');
  return crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
}

// ٢٨ ديسمبر: النشر اتوقف ٧٠ دقيقة لأن نداء جيت هاب ضرب مهلة
// ([publish] The operation was aborted due to timeout) والمحاولة اللي بعدها
// لقت نفسها في نافذة الحصة فمافيش كوميت. المهلة بقت 45 ثانية، وأي مهلة
// أو خطأ شبكة بيتعاد مرتين (٣ محاولات)، وبعدها خطأ واضح في اللوج.
// منطق النشر نفسه ما اتغيرش: 422 «not a fast forward» ليه مساره الخاص تحت.
const API_TIMEOUT_MS = Math.max(5000, Number(process.env.PUBLISH_API_TIMEOUT_MS || 45000));
function isTimeoutErr(e) {
  return /aborted due to timeout|etimedout|eai_again|econnreset|socket hang up|fetch failed|network/i.test(String((e && e.message) || e));
}
async function withTimeoutRetry(fn, label, tries = 3) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (!isTimeoutErr(e)) break;
      if (i === tries - 1) break;
      console.warn('[publish] ' + label + ' انتهت المدة — إعادة محاولة ' + (i + 2) + '/' + tries);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (isTimeoutErr(last)) {
    console.error('[publish] ' + label + ' فشل بعد ' + tries + ' محاولة (مهلة/شبكة): ' + String((last && last.message) || last).slice(0, 200));
  }
  throw last;
}
const DATA_REPO = process.env.STATE_REPO || '';
const DATA_BRANCH = process.env.STATE_BRANCH || 'main';
const DATA_RAW = 'https://raw.githubusercontent.com/' + DATA_REPO + '/' + DATA_BRANCH;

// ٢٨ ديسمبر: قراءة أيام التصحيح من raw (أسرع وأخف من contents API، ومابتحسبش على
// حصة الـAPI). ملف اليوم نفسه (srcDay) بيفضل من الـAPI عشان الطزاجة، لأن ده اللي
// بيتنشر للزوار.
function readDayRaw(name) {
  return withTimeoutRetry(async () => {
    if (DATA_REPO) {
      try {
        const r = await fetch(DATA_RAW + '/' + name + '?t=' + Date.now(), {
          headers: { 'user-agent': 'trend-24-publisher' },
          signal: AbortSignal.timeout(API_TIMEOUT_MS),
        });
        if (r.ok) return { text: await r.text(), raw: true };
      } catch (e) { /* بنرجع للـAPI */ }
    }
    return store.ghGetFile(name);
  }, 'read ' + name);
}

// ٢٨ ديسمبر: قراءة ملف اليوم من contents API بتضرب مهلة من Render باستمرار
// (اتقاس ٣ مرات: 2/3 و3/3)، فبقينا نقراه من raw برضه. ?t= عشان كاش الـCDN
// مايرجعش نسخة قديمة.
function readDay(name) {
  return readDayRaw(name);
}

async function api(path, opts) {
  return withTimeoutRetry(async () => {
    const r = await fetch('https://api.github.com' + path, Object.assign({
      headers: {
        authorization: 'Bearer ' + CODE_TOKEN,
        accept: 'application/vnd.github+json',
        'user-agent': 'trend-24-publisher',
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    }, opts || {}));
    if (!r.ok) throw new Error('github ' + r.status + ' ' + path + ' ' + (await r.text()).slice(0, 120));
    return r.json();
  }, 'github ' + path.split('?')[0]);
}

async function rawJson(name) {
  try {
    const r = await fetch(RAW + '/' + name + '?t=' + Date.now(), {
      headers: { 'user-agent': 'trend-24-publisher' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    if (e && (e.name === 'AbortError' || /abort|timeout/i.test(String(e.message || '')))) {
      console.warn('[net] ' + name + ': عدّى السقف 8000ms — تخطي');
    }
    return null;
  }
}

// ٢٨ ديسمبر: الإخفاءات بتتكتب في site.json اللي الموقع العام بيقرا منه. أي عملية
// نشر بإعدادات مش محمّلة (hiddenPages فاضية) بتمسح الإخفاءات كلها من الجمهور —
// حصلت فعلًا مع تشغيلة publish-once. القاعدة: لو المحلي صفر والمنشور فيه إخفاءات،
// بنحتفظ بالمنشور. الإرجاع المقصود (شيل id واحد) مش بيتمنع.
async function publicConfigSafe() {
  const mine = publicConfig();
  try {
    const prev = await rawJson('site.json');
    const prevHides = (prev && Array.isArray(prev.hiddenPages)) ? prev.hiddenPages : [];
    if ((mine.hiddenPages || []).length === 0 && prevHides.length > 0) {
      console.warn('[publish] site.json: الإعدادات المحلية فيها ٠ إخفاء والمنشور فيه ' + prevHides.length + ' — بنحتفظ بالمنشور');
      mine.hiddenPages = prevHides;
      const prevItems = (prev && Array.isArray(prev.hiddenItems)) ? prev.hiddenItems : [];
      if ((mine.hiddenItems || []).length === 0 && prevItems.length > 0) mine.hiddenItems = prevItems;
    }
  } catch (e) { console.warn('[publish] site.json guard: ' + String((e && e.message) || e)); }
  return mine;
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

// الفيد لازم يمشي مع اللي ليه صفحة: أي كارت في الفيد مالوش صفحة = 404 للقارئ.
// ٢٤ ديسمبر: اتقاس ٣ كروت ميتة من ٢٨ على فيرصل، لأن feed.json كان بيتكتب من
// داتا الدورة الخام قبل ما مقال العنصر يتكتب في articles، فالصفحة ماكانتش موجودة.
// بنسمح بالعناصر اللي ليها صفحة منشورة (موجودة في index)، وبنسيب أي عنصر مالوش
// id زي صفوف health — دي مش كروت أصلًا.
function publishedOnly(data, index) {
  if (!data || typeof data !== 'object') return data;
  const out = {};
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (!Array.isArray(v)) { out[k] = v; continue; }
    out[k] = v.filter((it) => {
      if (!it || typeof it !== 'object') return true;
      const id = it.id == null ? '' : String(it.id);
      return !id || Object.prototype.hasOwnProperty.call(index, id);
    });
  }
  return out;
}

// data = نتيجة الدورة، أو null لو عايزين ننشر الأرشيف بس
async function publish(data, opts) {
  if (!CODE_TOKEN) return { skipped: 'no token' };
  const day = dayKey();
  let todayFile = await readDay('articles/' + day + '.json');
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
    todayFile = await readDay('articles/' + srcDay + '.json');
    if (!todayFile || !todayFile.text) return { skipped: 'no archive for ' + srcDay };
    console.log('[publish] no file for ' + day + ' yet - publishing ' + srcDay + ' instead');
  }
  let today = todayFile.text;
  const ids = Object.keys(JSON.parse(today));

  // ٣٠ ديسمبر: الفهرص اتكتب مرة بـ٨٠ مفتاح بدل ١٠٥٠٠ لأن قراءة index.json فشلت
  // ورجعت null، والكود كان بيبني فهرس جديد من يوم النهاردة بس. قراءة فاشلة معناها
  // منكتبش الفهرس خالص، مش نمسح اللي موجود.
  const prevIndexRaw = await rawJson('index.json');
  const indexOk = !!prevIndexRaw && typeof prevIndexRaw === 'object' && Object.keys(prevIndexRaw).length > 0;
  if (!indexOk) console.warn('[publish] index.json مش مقروء — الفهرس مش هيتكتب الدورة دي (حماية من المسح)');
  const index = Object.assign({}, indexOk ? prevIndexRaw : {});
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
  // آخر كوميت أرشيف بناخده من head نفسه مش من ذاكرة العملية: على Vercel كل نداء
  // عملية جديدة، وعلى Render المجاني العملية بتقوم وتنام. من غير كده الـrestart
  // كان هيفتح الباب لكوميت في أول دورة بعد كل قومة.
  if (!lastCommitAt) {
    const hm = String((head.commit && head.commit.message) || '');
    const hat = Date.parse((head.commit && head.commit.author && head.commit.author.date) || '') || 0;
    if (/^archive /.test(hm) && hat) lastCommitAt = hat;
    else {
      // ٢٣ ديسمبر: بعد أي deploy آخر كوميت على main بيبقى كوميت كود، مش أرشيف.
      // زمان كنا بنفضل من غير بصمة، فأول دورة بعد كل deploy كانت بتعمل كوميت
      // زيادة. دلوقت بنسأل عن آخر كوميت لمس archive/ تحديدًا.
      try {
        const ac = await api('/repos/' + CODE_REPO + '/commits?path=archive&per_page=1');
        const at = Date.parse((ac && ac[0] && ac[0].commit && ac[0].commit.author && ac[0].commit.author.date) || '') || 0;
        if (at) lastCommitAt = at;
      } catch (e) { console.warn('[publish] archive date: ' + e.message); }
    }
  }
  // تريجر تالت: editorial.json نفسه (٢٢ ديسمبر).
  // التصحيح بيتطبق في ذاكرة المحرك لما بيكتب ملف اليوم، ومش مضمون إن الملف ده
  // يتكتب في نفس الدورة — فبصمة اليوم ممكن تفضل زي ما هي والصفحة تفضل بنصها القديم.
  // فبنقارن بصمة editorial.json في ريبو الكود، وأول ما تتغير بنعيد نشر كل يوم
  // فيه صفحة معدّلة.
  // أول مرة في العملية بنسجّل البصمة الحالية كأساس مش كتغيير (على Vercel كل نداء
  // عملية جديدة)، والتغيير اللي بيحصل والعمية نايمة بيتلقط من تواريخ الكوميت.
  const edSha = existing.get('editorial.json');
  let edDays = [];
  const edShaChanged = Boolean(edSha && lastEditorialSha && edSha !== lastEditorialSha);
  if (edSha) lastEditorialSha = edSha;
  let edCommitAt = 0;
  if (!edShaChanged && lastCommitAt) {
    try {
      const edc = await api('/repos/' + CODE_REPO + '/commits?path=editorial.json&per_page=1');
      edCommitAt = Date.parse((edc && edc[0] && edc[0].commit && edc[0].commit.author && edc[0].commit.author.date) || '') || 0;
    } catch (e) { console.warn('[publish] editorial date: ' + e.message); }
  }
  const edFresh = Boolean(edCommitAt && lastCommitAt && edCommitAt > lastCommitAt);
  if (edShaChanged || edFresh) {
    // ٢٣ ديسمبر: التصحيح بيتطبق في المحرك قبل النشر في نفس الدورة (engine.js:116)،
    // لكن ملف اليوم بيتحفظ بحفظ مؤجل ١٥ ثانية، فأول كوميت بعد التصحيح ممكن يطلع
    // بالنص القديم واللي بعده بعد ٣٠ دقيقة — ده حصل فعلاً: ٥٢ دقيقة تأخير.
    // فبنستنى شوية ونقرا ملف اليوم تاني قبل ما نبني الكوميت.
    if (ED_WAIT_MS > 0) await new Promise((r) => setTimeout(r, ED_WAIT_MS));
    // محاولتين: واحدة بعد الانتظار الحالي، وواحدة بعد ED_RETRY_MS لو مااتغيرش
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        if (!(ED_RETRY_MS > 0)) break;
        await new Promise((r) => setTimeout(r, ED_RETRY_MS));
      }
      try {
        const fresh = await readDay('articles/' + srcDay + '.json');
        if (fresh && fresh.text && fresh.text !== today) {
          today = fresh.text;
          files['archive/' + srcDay + '.json'] = today;
          for (const id of Object.keys(JSON.parse(today))) index[id] = srcDay;
          console.log('[publish] editorial: ملف اليوم اتحدّث قبل النشر' + (attempt ? ' (المحاولة التانية)' : ''));
          break;
        }
      } catch (e) { console.warn('[publish] re-read day: ' + e.message); }
    }
    for (const id of Object.keys(EDITORIAL || {})) {
      const d = String(prevIndex[id] || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d !== srcDay) extra.add(d);
    }
    edDays = [...extra];
    if (edDays.length) console.log('[publish] editorial changed: republishing ' + edDays.length + ' day(s)');
  }
  const publishedDays = [];
  for (const d of extra) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || d === srcDay) continue;
    try {
      const got = await readDayRaw('articles/' + d + '.json');
      if (got && got.text) { files['archive/' + d + '.json'] = got.text; publishedDays.push(d); }
    } catch (e) { console.warn('[publish] day ' + d + ': ' + e.message); }
    await new Promise((r) => setTimeout(r, 150)); // بالترتيب وبهدوء: raw بتحدد الطلبات الكتير
  }
  if (indexOk) files['archive/index.json'] = JSON.stringify(index);
  files['archive/site.json'] = JSON.stringify(await publicConfigSafe());
  if (data) {
    const feedJson = JSON.stringify(publishedOnly(data, index));
    files['archive/feed.json'] = feedJson;
    // ٣٠ ديسمبر: /feed.json العام كان بيتكتب بس لما build-static يشتغل، فبقى
    // متجمّد عند ٢٨ ديسمبر (updatedAt 2026-12-28T09:31:49Z) بينما أرشيف الأيام
    // بيتحدّث كل ٣٠ دقيقة. بقى بيتكتب مع نفس النشر، من نفس اليوم المنشور.
    files['public/feed.json'] = feedJson;
  }

  const changed = Object.keys(files).filter((p) => existing.get(p) !== blobSha(files[p]));
  if (!changed.length) return { skipped: 'no change', srcDay, editorialDays: edDays.length, head: head.sha };

  // الحالات اللي مبتستناش الحصة: تصحيح محرر (فوق)، وتغيير في اللوحة بيغيّر
  // site.json (إخفاء صفحة أو عنصر، التصميم، الأقسام). extraDays لوحده مش تريجر:
  // editorialApplied بيرجّع آخر 20 تصحيح كل دورة، فكان هيلغي الحصة تمامًا لساعات.
  const forced = Boolean(edShaChanged || edFresh || changed.indexOf('archive/site.json') !== -1);
  if (!forced && PUB_MS > 0 && lastCommitAt && Date.now() - lastCommitAt < PUB_MS) {
    return {
      skipped: 'throttled', srcDay,
      wouldChange: changed.length,
      sinceMin: Math.round((Date.now() - lastCommitAt) / 60000),
      nextInMin: Math.ceil((PUB_MS - (Date.now() - lastCommitAt)) / 60000),
    };
  }
  if (DRY) return { dry: true, wouldChange: changed, head: head.sha, forced };

  const entries = [];
  for (const p of changed) {
    const blob = await api('/repos/' + CODE_REPO + '/git/blobs', {
      method: 'POST',
      body: JSON.stringify({ content: Buffer.from(files[p], 'utf8').toString('base64'), encoding: 'base64' }),
    });
    entries.push({ path: p, mode: '100644', type: 'blob', sha: blob.sha });
  }
  // ٢٨ ديسمبر: main بيتحرك تحت إيدينا. عامل الشروح بيكتب editorial.json كل دقيقة،
  // فبين ما بنقرا head ونعمل PATCH للـref، الفروع بتبقى مش fast-forward وجيتهاب بيرفض
  // بـ422 — والنشر كان بيقف بالكامل (اتقاس ٢٨ ديسمبر: ٨٤ دقيقة من غير كوميت أرشيف).
  // الحل: إعادة قراءة head وبناء كوميت جديد عليه، مرتين كحد أقصى، وبعدها خطأ واضح.
  const msg = 'archive ' + day + ' ' + new Date().toISOString().slice(11, 19) + 'Z';
  let curHead = head;
  let commit = null;
  for (let attempt = 0; attempt <= 2; attempt++) {
    const newTree = await api('/repos/' + CODE_REPO + '/git/trees', {
      method: 'POST',
      body: JSON.stringify({ base_tree: curHead.commit.tree.sha, tree: entries }),
    });
    commit = await api('/repos/' + CODE_REPO + '/git/commits', {
      method: 'POST',
      body: JSON.stringify({ message: msg, tree: newTree.sha, parents: [curHead.sha] }),
    });
    try {
      await api('/repos/' + CODE_REPO + '/git/refs/heads/' + CODE_BRANCH, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha }),
      });
      break;
    } catch (e) {
      const race = /^github 422 .*(not a fast forward)/i.test(String((e && e.message) || ''));
      if (!race || attempt === 2) {
        console.error('[publish] فشل تثبيت الكوميت بعد ' + (attempt + 1) + ' محاولة: ' + String((e && e.message) || e).slice(0, 200));
        throw e;
      }
      console.warn('[publish] main اتحرك تحت إيدينا (422 not a fast forward) — بنقرا head تاني ونعيد، محاولة ' + (attempt + 2));
      curHead = await api('/repos/' + CODE_REPO + '/commits/' + CODE_BRANCH);
    }
  }
  lastCommitAt = Date.now();
  return { commit: commit.sha, changed, srcDay, editorialDays: edDays.length, days: publishedDays.length, daysChanged: changed.filter((x) => /^archive\/\d{4}-\d{2}-\d{2}\.json$/.test(x)).length, shaChanged: shaChanged.length, shaDays: shaChanged.slice(0, 5) };
}

module.exports = { publish, publicConfig, publishedOnly };

if (require.main === module) {
  publish(null).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error('publish failed: ' + e.message); process.exit(1); });
}
