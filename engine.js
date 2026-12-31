'use strict';
// محرك الدورة: نفس الكود اللي بيشتغل في السيرفر، متجمّع هنا عشان السيرفر والـtick يستخدموه
// (نقل ميكانيكي من server.js من غير أي تغيير في السلوك)
const { collect } = require('./collect');
const summary = require('./summary');
const store = require('./store');
const imgcheck = require('./imgcheck');
const metrics = require('./metrics');
const publisher = require('./publisher');
const images = require('./images');

// كاش فحص الصور: بنقراه من ريبو الحالة قبل أول دورة، فالصفحة تبقى جاهزة بسرعة بعد أي restart
let lastCacheSave = 0;
async function warmImageCache() {
  try {
    const f = await store.ghGetFile(imgcheck.CACHE_FILE);
    if (f && f.text) {
      const n = imgcheck.importCache(f.text);
      if (n) console.log('[gate] كاش الصور: ' + n + ' صورة من آخر مرة');
    }
  } catch (e) {
    console.error('[gate] كاش الصور مش اتقري:', String((e && e.message) || e));
  }
}

// بوابة النشر: تفسير أول، بعدين فحص الصورة، وبعد كده النشر
// الفحص السريع: بنتأكد من الصور الموجودة بس (بالكاش بتاع آخر مرة)، من غير ما نستنى جلب صور جديدة.
// كده الصفحة تبقى جاهزة في ثواني بعد أي restart، وجلب الصور الناقصة يكمّل في الخلفية
async function gateVerify(data) {
  try {
    // ٣٠ ديسمبر: من ٢٦٠ لـ١٠٠ صورة في الدورة — كل صورة بتنزّل بايتات حقيقية
    const res = await imgcheck.verifyAll(data, { limit: 100, concurrency: 8 });
    imgcheck.countHeld(data);
    return res;
  } catch (e) {
    console.error('[gate] فشل فحص الصور:', String((e && e.message) || e));
    return { checked: 0, ok: 0, bad: 0 };
  }
}

// جلب صور للعناصر الناقصة + إعادة فحصها (بيشتغل في الخلفية بعد ما الصفحة تظهر)
async function gateFill(data, need, budgetMs) {
  try {
    if (!need || !need.length) return;
    const t0 = Date.now();
    const BATCH_MS = Math.max(10000, Number(budgetMs) || 240000); // أقصى وقت للجلب في الدورة الواحدة
    // ٣٠ ديسمبر (باندويث): سقف صريح للصور في الدورة الواحدة — قبل كده اللوب كان بيفضل
    // ينزّل لحد ما الوقت يخلص، فوصل ١٠٨ صورة في دورة واحدة.
    const BW_RESET_AT = Date.UTC(2027, 0, 1, 0, 0, 0);
    const bwSaving = Date.now() < BW_RESET_AT;
    const MAX_ITEMS = Math.max(1, Number(process.env.IMG_FILL_PER_CYCLE || 0) || (bwSaving ? 2 : 5));
    // ٣١ ديسمبر ٣:٣٣ص (قرار أحمد): رجعنا بوابة الصورة، وبنسيب الصور تتجاب بدل ما نحبس الأخبار.
    // ١٠ صور بالكتير في الدورة (~١–٢ ميجا)، وبدورة ٢٤٠ دقيقة يبقى الاستهلاك ضئيل.
    // الأولوية للعناصر اللي عندها تفسير (وصلت بوابة النشر) — الباقي يستنى الدورة الجاية.
    const withArt = (need || []).filter((it) => it && it.art && String(it.art).trim());
    if (withArt.length) need = withArt;
    // ٣٠ ديسمبر (باندويث — مؤقت لحد ١ يناير): مفيش أي طلب على صفحة مقال عشان og:image.
    // بنستخدم بس الصورة اللي جاية جوه الفيد نفسه، والعنصر اللي مالوش صورة في الفيد يفضل من غيرها.
    if (String(process.env.IMG_FEED_ONLY || (bwSaving ? '1' : '0')) !== '0') {
      const gotFeed = await images.feedFallback((need || []).slice(0, MAX_ITEMS));
      if (gotFeed) console.log('[gate] صور من الفيد: ' + gotFeed + ' | باقي: ' + Math.max(0, need.length - gotFeed));
      imgcheck.countHeld(data);
      return;
    }
    let taken = 0;
    let got = 0;
    let batch = need;
    while (batch.length && Date.now() - t0 < BATCH_MS && taken < MAX_ITEMS) {
      const take = batch.slice(0, Math.min(20, MAX_ITEMS - taken));
      batch = batch.slice(take.length);
      taken += take.length;
      got += await images.fill(take, { limit: Math.min(20, MAX_ITEMS), concurrency: 3, space: 400 });
      for (const it of take) {
        if (!it.image) continue;
        const v = await imgcheck.verify(it.image);
        const soft = !v.ok && v.soft === true;
        it.imgOk = !!v.ok || soft;
        it.imgSoft = soft;
        it.imgReason = v.reason || '';
        if (it.imgOk) { metrics.bump('imgOk'); }
        else {
          it.imgBad = it.image; it.image = '';
          // فشل مؤقت (429 / 403 / تايم أوت / الشبكة) مش معناه إن مفيش صورة:
          // مش بنحسبه محاولة فاشلة، بنستنى شوية وبنعيد. ٤٢٩ عمره ما يبقى "مفيش صورة".
          if (transientReason(v.reason)) it.imgRetryAt = Date.now() + 5 * 60 * 1000;
          else it.imgTries = (it.imgTries || 0) + 1;
          metrics.bump('imgBad');
          metrics.bump('reason', v.reason || 'unknown');
        }
      }
      // اللي لسه من غير صورة بعد ما جربنا كل حاجة: بيتسجل سببه بدل ما يفضل مجهول
      // اللي لسه من غير صورة: بنحط صورة الفيد بديل (لو مقاسها مقبول) عشان ما يفضلش فاضي
      await images.feedFallback(take);
      for (const it of take) {
        if (it.image || it.imgOk === true) continue;
        it.imgReason = it.imgReason || 'no-image-found';
        it.imgTries = (it.imgTries || 0) + 1;
        // بعد ٣ محاولات بنبطّئ البحث مش بنقفل الصف: كل ١٥ دقيقة نجرب تاني،
        // عشان صف اتقفل مرة ما يفضلش من غير صورة للأبد
        if (it.imgTries >= 3) it.imgRetryAt = Date.now() + 15 * 60 * 1000;
        metrics.bump('imgNoFind');
      }
      imgcheck.countHeld(data);
    }
    if (got) console.log('[gate] صور جديدة: ' + got + ' | باقي: ' + batch.length);
    if (Date.now() - lastCacheSave > 20 * 60 * 1000) {
      lastCacheSave = Date.now();
      // ٢٩ ديسمبر: الحفظ كان بيضرب "aborted due to timeout" كل دورة، فالكاش عمره
      // ما اتخزن والدورة الجديدة بترجع تجيب نفس الصور من الأول. مهلة أطول للنوع ده
      // + محاولة تانية، والطابع الزمني بيتصفّر لو فشلت الاتنين عشان نجرب الدورة الجاية.
      const saveCache = (tries) => store.ghPutFile(imgcheck.CACHE_FILE, imgcheck.exportCache(), 'imgcache ' + new Date().toISOString(), { timeoutMs: 90000 })
        .then(() => console.log('[gate] كاش الصور اتحفظ'))
        .catch((e) => {
          console.error('[gate] كاش الصور مش اتحفظ:', String((e && e.message) || e));
          if (tries > 1) return new Promise((res) => setTimeout(res, 5000)).then(() => saveCache(tries - 1));
          lastCacheSave = 0;
        });
      saveCache(2);
    }
  } catch (e) {
    console.error('[gate] فشل جلب الصور:', String((e && e.message) || e));
  }
}

// فشل مؤقت: بيتصلح لوحده لو استنينا، فمش بنحسبه فشل نهائي
const TRANSIENT = /http-(429|403|408|5\d\d)|timeout|fetch-failed|error:/i;
function transientReason(r) { return TRANSIENT.test(String(r || '')); }

function needsImage(data) {
  const pri = (it) => (it.__sec === 'news' ? 0 : it.__sec === 'games' || it.__sec === 'worldnews' ? 1 : 2);
  // كل العناصر الناقصة، مش أول 80 بس: العنصر اللي برّه الـ80 كان بيستنى دورة كاملة
  // وعدّاد "مستني صورة" كان بيكبر من غير ما حد يحاول يجيب له صورة
  return imgcheck.itemsOf(data)
    .filter((it) => !it.image && !(it.imgRetryAt && it.imgRetryAt > Date.now()))
    .sort((a, b) => pri(a) - pri(b));
}

async function runCycle(state, opts) {
  if (state.refreshing) return { skipped: 'busy' };
  state.refreshing = true;
  const t0 = Date.now();
  try {
    const data = await collect();
    // ٣٠ ديسمبر: علامات خطوات — عشان لو دورة علّقت نعرف عند أي خطوة بالظبط
    console.log('[cycle] جمع ' + (Date.now() - t0) + 'ms');
    // تعديلات المحرر بتتطبق كل دورة، مش بس وقت الـrestart
    try { await summary.applyEditorial(); } catch (e) { console.warn('[editorial] ' + String((e && e.message) || e)); }
    console.log('[cycle] محرر ' + (Date.now() - t0) + 'ms');
    await gateVerify(data);
    console.log('[cycle] صور ' + (Date.now() - t0) + 'ms');
    // العناصر اللي محتاجة صورة بنجيبها بعد ما الصفحة تظهر، مش قبلها
    const pending = needsImage(data);
    // بنحتفظ بالصفوف الأصلية: decorate بيستبدل المصفوفة بالعناصر الجاهزة بس،
    // فلو استدعيناه تاني بعد جلب الصور محتاجين الأصل عشان العناصر اللي بقت جاهزة ترجع
    const raw = {
      news: data.news, worldNews: data.worldNews, gameNews: data.gameNews,
      social: data.social, facebook: data.facebook,
      gamesNews: data.games && data.games.news,
    };
    summary.decorate(data);
    summary.decorateTrends(data);
    data.updatedAt = Date.now();
    state.data = data;
    state.at = Date.now();
    state.error = null;
    if (pending.length) {
      const fill = gateFill(data, pending, opts && opts.awaitFillMs)
        .then(() => {
          // بعد ما صور جديدة توصل: بنعيد ترتيب الصفحة عشان العناصر اللي بقت جاهزة تظهر
          data.news = raw.news;
          data.worldNews = raw.worldNews;
          data.gameNews = raw.gameNews;
          data.social = raw.social;
          data.facebook = raw.facebook;
          if (data.games && raw.gamesNews) data.games.news = raw.gamesNews;
          summary.decorate(data);
          summary.decorateTrends(data);
          data.updatedAt = Date.now();
          state.data = data;
          console.log('[gate] الصفحة اتحدّثت بعد جلب الصور');
        })
        .catch(() => {});
      if (opts && opts.awaitFillMs) await fill;
    }
    // نشر الأرشيف والفيد لريبو الكود عشان Vercel يقراهم (مش بيوقف الدورة لو فشل)
    if (!(opts && opts.noPublish)) {
      const extraDays = (summary.editorialApplied ? summary.editorialApplied() : []).map((x) => x.day).filter(Boolean);
      publisher.publish(state.data, { extraDays, full: !state.__publishedOnce })
        .then((r) => { state.__publishedOnce = true; return r; })
        .then((r) => { if (r && (r.commit || r.skipped)) console.log('[publish] ' + JSON.stringify(r)); })
        .catch((e) => console.warn('[publish] ' + String((e && e.message) || e)));
    }
    const bad = data.health.filter((h) => !h.ok).map((h) => h.name);
    console.log('[refresh] ok in ' + (Date.now() - t0) + 'ms | egypt=' + data.egypt.length +
      ' arab=' + data.arab.length + ' news=' + data.news.length + ' wiki=' + data.wiki.length +
      (bad.length ? ' | failed: ' + bad.join(', ') : ''));
  } catch (err) {
    state.error = String(err.message || err);
    console.error('[refresh] failed:', state.error);
  } finally {
    state.refreshing = false;
  }
}


// ٢٨ ديسمبر: النشر بقى له مؤقت مستقل. قبل كده كان بيتنادى في آخر الدورة بس، ولما
// الدورة بقت ٥–٩ دقايق النشر اتأخر/فشل. المنطق نفسه ما اتغيرش: نفس publisher.publish
// ونفس الحصة (PUBLISH_MINUTES) جوّاه.
let publishing = false;
async function publishNow(state, reason) {
  if (publishing) return { skipped: 'busy' };
  if (!state || !state.data) return { skipped: 'no-data' };
  publishing = true;
  try {
    const extraDays = (summary.editorialApplied ? summary.editorialApplied() : []).map((x) => x.day).filter(Boolean);
    const r = await publisher.publish(state.data, { extraDays, full: !state.__publishedOnce });
    state.__publishedOnce = true;
    if (r && (r.commit || r.skipped)) console.log('[publish] ' + (reason ? reason + ' ' : '') + JSON.stringify(r));
    return r;
  } catch (e) {
    console.warn('[publish] ' + String((e && e.message) || e));
    return { error: String((e && e.message) || e) };
  } finally {
    publishing = false;
  }
}

module.exports = { warmImageCache, gateVerify, gateFill, needsImage, runCycle, publishNow };
