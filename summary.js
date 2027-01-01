'use strict';
// ملخصات عربية لكل خبر + أرشيف الصفحات (عشان اللينكات اللي اتشيرت تفضل شغالة)
const { isExplicit } = require('./filter');
const store = require('./store');
const imgcheck = require('./imgcheck');
const metrics = require('./metrics');

/* ---------- id ثابت لكل خبر (نفس الحساب في السيرفر والمتصفح) ---------- */
function itemId(url) {
  const s = String(url || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36).padStart(7, '0');
}

const ENGINE = String(process.env.SUMMARY_ENGINE || 'auto').toLowerCase();
const usingGemini = () => ENGINE === 'gemini' || (ENGINE === 'auto' && !!process.env.GEMINI_API_KEY);
// الموديل المجاني على جوجل بيستحمل معدل أعلى بكتير من الـ endpoint المجهول
// المسافة بين طلبين: جيميني المجاني بيستحمل حوالي ١٥ طلب في الدقيقة، فبنقف على ٤.٢ ثانية
// (١٤ طلب/دقيقة) عشان يبقى أسرع من غير ما نضرب الحد وناخد 429
const GAP_MS = Math.max(3000, Number(process.env.SUMMARY_GAP_MS || 0) || (usingGemini() ? 4200 : 46000));
const MAX_QUEUE = Math.max(1, Number(process.env.SUMMARY_MAX_QUEUE || 60));
const GROQ_GAP_MS = Math.max(300, Number(process.env.SUMMARY_GROQ_GAP_MS || 0) || 1200);
const ALT_GAP_MS = Math.max(300, Number(process.env.SUMMARY_ALT_GAP_MS || 0) || 3000);
let lastProvider = '';
const KEEP_DAYS = Math.max(1, Number(process.env.ARTICLE_KEEP_DAYS || 21));
// رقم نسخة البرومبت: لو اتغير، الملخصات القديمة بتتكتب تاني بالنسخة الجديدة
const PROMPT_VERSION = 3;
// نص المحرك البديل مبيتنشرش غير لما نراجعه: بيتخزن draft لحد ما ALT_TEXT_PUBLISH=1
const ALT_PUBLISH = String(process.env.ALT_TEXT_PUBLISH || '') === '1';
let altLogged = 0;

// تفسيرات كتبناها بإيدينا: editorial.json (id الخبر/الترند -> النص). بتتقدم على أي نص مولد،
// وبنستخدمها عشان مفيش صفحة تتنشر من غير تفسير جاهز.
let EDITORIAL = {};
try { EDITORIAL = require('./editorial.json'); } catch (e) { EDITORIAL = {}; }
// 24 Dec: a hard budget for one applyEditorial pass. Anything left over waits
// for the next cycle instead of holding the archive load open.
const EDITORIAL_MAX_MS = Math.max(2000, Number(process.env.EDITORIAL_MAX_MS || 120000));

// 24 Dec: editorial.json is edited on main several times a day, and the copy inside
// the container is frozen at build time. Without this, every editorial change needs a
// manual deploy, and each deploy eats the Vercel quota that the site's own publishing
// depends on. Re-read it at most every 5 minutes, with a hard timeout, and never let a
// failed fetch break the archive load.
const EDITORIAL_REFRESH_MS = Math.max(60000, Number(process.env.EDITORIAL_REFRESH_MS || 300000));
const EDITORIAL_RAW = 'https://raw.githubusercontent.com/mego0423/trend-24/main/editorial.json';
let editorialFetchedAt = 0;
let editorialFetching = null;
async function refreshEditorial() {
  if (Date.now() - editorialFetchedAt < EDITORIAL_REFRESH_MS) return false;
  if (editorialFetching) return editorialFetching;
  editorialFetchedAt = Date.now();
  editorialFetching = (async () => {
    try {
      const r = await fetch(EDITORIAL_RAW + '?v=' + Math.floor(Date.now() / 60000), {
        headers: { 'user-agent': 'trend-24' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return false;
      const j = await r.json();
      if (!j || typeof j !== 'object' || Array.isArray(j)) return false;
      const n = Object.keys(j).length;
      if (!n) return false;
      EDITORIAL = j;
      return true;
    } catch (e) {
      console.warn('[editorial] سحب editorial.json فشل: ' + String((e && e.message) || e));
      return false;
    } finally {
      editorialFetching = null;
    }
  })();
  return editorialFetching;
}

const SYS = [
  'انت محرر أخبار مصري في موقع ترند ٢٤، وبتكتب لجمهور مصري على السوشيال ميديا.',
  'اكتب ملخص للخبر من ٣ لـ ٤ جمل بالمصري العادي: زي ما حد بيحكي لصاحبه، مش فصحى جرنال ومش عامية زيادة.',
  'القواعد:',
  '١. أول جملة هي الخبطة: أقوى معلومة في الخبر نفسه (رقم، اسم، قرار، نتيجة) بصياغة قصيرة تشد. من غير سؤال ومن غير مبالغة.',
  '٢. بعدها الجمل اللي فيها الحقائق المهمة، كل جملة معلومة جديدة، بالترتيب.',
  '٣. استخدم التفاصيل اللي في النص. ممنوع تخترع أرقام أو أسماء أو نتايج مش موجودة.',
  '٣-ب. لازم يكون التفسير بتاع الخبر ده بالتحديد: سمّي الاسم أو المكان أو الرقم اللي في العنوان نفسه، وبنفس صيغته. ممنوع تفسير يصلح لأي خبر تاني أو كلام عام.',
  '٤. ممنوع الحشو والتحفظ: ممنوع "التفاصيل المتاحة لا توضح" و"لم يتسن لنا التأكد" و"حسب النص" و"المقال بيقول". لو النص فيه معلومتين اكتب جملتين مضبوطين أحسن من أربعة فيهم كلام فاضي.',
  '٥. ممنوع تكتب كلمة العنوان أو الوصف، وممنوع سؤال بلاغي أو "هل تعلم"، وممنوع هاشتاج أو إيموجي.',
  '٦. متنسخش صياغة المصدر: اكتب بأسلوبك، ومتاخدش أكتر من ٣ كلمات ورا بعض حرفيًا.',
  '٧. الطول ٦٠ لـ ٩٠ كلمة — الحد الأدنى ٦٠ كلمة (٣٥٠ حرف على الأقل). أي نص أقصر من كده بيترفض ومش هيتنشر، فمتكتبش أقل من ٦٠ كلمة.',
  '٧-ب. لازم يكون في النص حاجة زيادة على الخبر الأصلي: سياق (إيه اللي حصل قبله)، أو رقم أو مقارنة موجودة في نفس النص، أو «اللي بعده» (إيه المتوقع). كل ده من غير اختراع أي حقيقة.',
  '٨. سيب مسافة بعد كل نقطة أو علامة استفهام، وتأكد إن كل كلمة مكتوبة كاملة.',
  '٩. خليك مصري في الكلام كله: قول "الماتش" مش "المباراة"، و"هدف" مش "هدفاً"، و"أعلنوا/قالوا" بصيغة الحكي العادي. أي كلمة فصحى ليها بديل مصري بنكتب المصري.',
  '١٠. ممنوع أي تاريخ نسبي: ممنوع النهاردة أو اليوم أو امبارح أو أمس أو بكرة أو "اليومين دول" أو أي صيغة زي دي. اكتب دايمًا التاريخ الميلادي كامل (مثال: الثلاثاء 22 ديسمبر 2026) من تاريخ نشر المقال أو من تاريخ الحدث نفسه، ولو المقال مش بيحدد التاريخ بشكل واضح اكتب الخبر من غير أي إشارة للوقت.',
  '   غلط: "مواقيت الصلاة للنهاردة اتغيرت، والمغرب بيأذن بدري."',
  '   صح: "مواقيت الصلاة يوم الثلاثاء 22 ديسمبر 2026 اتغيرت، والمغرب بيأذن بدري."',
  'أمثلة على النبرة المطلوبة:',
  '- "أسعار البنزين اتغيرت، واللي جاي ممكن يغلي حاجات تانية. قرار تحريك أسعار المنتجات البترولية خلّى الناس تسأل عن الخبز والمواصلات، والتضخم رجع تاني على الطاولة."',
  '- "مليون و٧٠٠ ألف مسافر في مطار شانغي اتسربت بياناتهم. المطار طلع تحذير للمسافرين من مكالمات وإيميلات نصب، وطلب منهم ياخدوا بالهم."',
].join('\n');

const SYS_TREND = [
  'انت محرر في موقع ترند ٢٤ المصري، وبتكتب تفسير قصير ليه كلمة معينة داخلة الترند دلوقت في بلد معين.',
  'القواعد:',
  '١. اكتب ٢ لـ ٣ جمل بالمصري العادي تشرح السبب اللي ورا الترند: إيه الخبر أو الحدث أو النقاش اللي خلّى الناس تدور على الكلمة دي.',
  '٢. التفسير بيتكتب من المقال الواحد اللي تحت بس. ممنوع تخترع أرقام أو أسماء أو نتايج أو تفاصيل مش موجودة فيه، وممنوع تجيب حاجة من مقال تاني.',
  '٣. سمّي مصدر المقال ده مرة واحدة بشكل طبيعي (مثلاً: حسب الجزيرة، أو اللي نشره اليوم السابع) من غير ما تنسخ عنوانه حرفيًا.',
  '٤. ممنوع أي جملة عن البحث نفسه في أول النص، ادخل في الخبر من أول كلمة.',
  '   غلط: "الناس بتدور على كلمة نوة مع استعدادات الإسكندرية لأمطار الشتاء. المحافظة رفعت حالة الطوارئ."',
  '   صح: "الإسكندرية رفعت حالة الطوارئ استعدادًا لأمطار الشتاء، والكلمة دخلت الترند بعد التحذيرات."',
  '٥. لو المادة قليلة اكتب جملة أو جملتين بس، ومتقولش أي حاجة مالهاش سند في العناوين.',
  '٦. ممنوع هاشتاج أو إيموجي أو سؤال بلاغي، وممنوع نسخ صياغة المصدر (متاخدش أكتر من ٣ كلمات ورا بعض حرفيًا).',
  '٧. اسم المصدر اللي هتذكره لازم يكون نفس المصدر المكتوب في سطر "المصدر" تحت، وممنوع تذكر مصدر تاني.',
  '٨. لو المقال مش واضح أو مش ليه علاقة بالكلمة، اكتب جملة واحدة بس تقول إن الكلمة داخلة الترند وإن الخبر المرتبط بيها لسه مش واضح، ومتخترعش تفسير.',
  '٩. لو اسم المصدر مكتوب بحروف إنجليزي، اكتبه زي ما هو بالإنجليزي (مثلاً Variety أو Marca أو BBC) وما تترجمهوش لحروف عربي.',
  '١٠. اكتب النص بس، من غير عنوان ولا مقدمة ولا كلمة "التفسير".',
  '١١. خليك مصري في الكلام كله: "الماتش" مش "المباراة"، "هدف" مش "هدفاً"، "أعلنوا/قالوا" مش "أعلن أن".',
  '١٢. ممنوع أي تاريخ نسبي: ممنوع النهاردة أو اليوم أو امبارح أو أمس أو بكرة أو "اليومين دول" أو أي صيغة زي دي. اكتب دايمًا التاريخ الميلادي كامل (مثال: الثلاثاء 22 ديسمبر 2026) من تاريخ نشر المقال أو من تاريخ الحدث نفسه، ولو المقال مش بيحدد التاريخ بشكل واضح اكتب الخبر من غير أي إشارة للوقت.',
  '١٣. الطول ٣٥٠ حرف على الأقل (٦ لـ ٨ جمل): إيه اللي حصل، وسياقه، واللي بعده. أي نص أقصر من كده بيترفض.',
  '   غلط: "الماتش اللي اتلعب النهاردة خلّى الكلمة تدخل الترند، والنتيجة كانت 2-0."',
  '   صح: "الماتش اللي اتلعب الثلاثاء 22 ديسمبر 2026 خلّى الكلمة تدخل الترند، والنتيجة كانت 2-0."',
].join('\n');

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html, re) {
  const m = String(html || '').match(re);
  return m ? stripHtml(m[1]) : '';
}

// بنجيب نص الخبر من صفحة المصدر نفسه (مش بننشره، بنستخدمه بس كمادة للملخص)
async function articleText(url) {
  if (!/^https?:/.test(String(url || ''))) return '';
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36', 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(9000),
      redirect: 'follow',
    });
    if (!res.ok) return '';
    const type = String(res.headers.get('content-type') || '');
    if (type && !/html|xml|text/i.test(type)) return '';
    const html = (await res.text()).slice(0, 400000);
    const og = metaContent(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) ||
      metaContent(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
    const paras = [];
    const re = /<p[^>]*>([\s\S]{40,600}?)<\/p>/gi;
    let m;
    while ((m = re.exec(html)) && paras.length < 8) {
      const t = stripHtml(m[1]);
      if (t && !/^(اقرأ|شاهد|تابع|اشترك|تابعنا|شارك|قد يعجبك)/.test(t)) paras.push(t);
    }
    const body = paras.join(' ').slice(0, 1100);
    return (og ? og + ' ' : '') + body;
  } catch {
    return '';
  }
}

function userMsg(it) {
  const parts = ['الخبر:'];
  parts.push('العنوان: ' + String(it.title || '').trim());
  const ex = String(it.summary || '').replace(/\s+/g, ' ').trim();
  if (ex) parts.push('التفاصيل: ' + ex);
  if (it.body) parts.push('نص من المصدر: ' + String(it.body).slice(0, 1100));
  if (it.source) parts.push('المصدر: ' + it.source);
  if (it.__relStrict) parts.push('ممنوع تماماً أي كلمة وقت نسبي في الرد: ممنوع النهاردة وممنوع امبارح وممنوع أمس وممنوع بكرة وممنوع اليومين. اكتب التاريخ الميلادي كامل، ولو مش عارف التاريخ اكتب الخبر من غير أي إشارة للوقت.');
  parts.push('اكتب الملخص العربي دلوقت.');
  return parts.join('\n');
}

// المقال المرجعي للترند: الاسم واللينك والتفسير من نفس المقال، فالترتيب ده هو اللي بيتحكم في الاتنين
function anchorOf(it) {
  const news = ((it && it.news) || []).filter((n) => n && n.title && n.url);
  if (!news.length) return null;
  const pin = String((it && it.sourceUrl) || '');
  if (pin) {
    const hit = news.find((n) => n.url === pin);
    if (hit) return hit;
  }
  const a = it && it.anchor;
  if (a && a.url) {
    const hit = news.find((n) => n.url === a.url);
    return hit || a;
  }
  return news[0];
}

function trendMsg(it) {
  const a = anchorOf(it);
  const src = String((it && it.source) || (a && a.source) || '').trim();
  const parts = ['الكلمة اللي داخلة الترند: ' + String(it.title || '').trim()];
  if (it.countryName) parts.push('البلد: ' + it.countryName);
  if (it.trafficLabel) parts.push('حجم البحث: ' + it.trafficLabel + ' بحث');
  if (a) {
    parts.push('المقال اللي التفسير بيتكتب منه — وهو نفسه اللي اسمه ولينكه هيتكتبوا على الصفحة:');
    parts.push('عنوان المقال: ' + String(a.title).trim());
    parts.push('المصدر: ' + (src || 'خبر'));
    if (it.body) parts.push('نص من المقال: ' + String(it.body).slice(0, 1100));
    parts.push('اكتب تفسير الكلمة من المقال ده بس، واسم المصدر اللي تذكره لازم يكون "' + (src || 'المصدر') + '" — ممنوع تنسب الكلام لمصدر تاني أو تذكر عنوان مش في المقال.');
    parts.push('مهم: لو الكلمة نفسها لاتيني أو أسماء فرق أو لاعبين أو حاجة أجنبية، اكتب الأسماء دي بالعربي زي ما هي مكتوبة في عنوان المقال، واذكرها جوه التفسير. اللي قارئ العنوان لازم يلاقي في التفسير نفس الأسماء أو نفس الموضوع، مش كلام عام يصلح لأي ترند.');
  } else {
    parts.push('مفيش مقال مرتبط بالكلمة.');
  }
  parts.push('اكتب التفسير العربي دلوقت.');
  return parts.join('\n');
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------- المحركات ---------- */
async function callPollinations(it, kind) {
  const body = {
    model: process.env.SUMMARY_MODEL || 'openai-fast',
    messages: [
      { role: 'system', content: kind === 'trend' ? SYS_TREND : SYS },
      { role: 'user', content: kind === 'trend' ? trendMsg(it) : userMsg(it) },
    ],
    temperature: 0.8,
    max_tokens: 420,
  };
  const res = await fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  const raw = await res.text();
  let j = null;
  try { j = JSON.parse(raw); } catch { throw new Error('pollinations: رد مش JSON'); }
  const err = j && j.error;
  if (err) {
    const m = /retry after (\d+)\s*s/i.exec(String(err.message || ''));
    pollinations429++;
    if (pollinations429 >= 2) pollinationsBlockedUntil = Date.now() + 10 * 60 * 1000;
    throw Object.assign(new Error('pollinations: ' + (err.code || 'error')), { waitMs: m ? Number(m[1]) * 1000 : 45000 });
  }
  const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!c) throw new Error('pollinations: رد فاضي');
  pollinations429 = 0;
  return c;
}

// مفتاحين جيميني (مشروعين مختلفين) = حصتين في اليوم
function geminiKeys() {
  // تلات مفاتيح على تلات مشاريع مستقلة: كل واحد ليه حصته وكولداونه لوحده
  return [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_2, process.env.GEMINI_API_KEY_3].filter(Boolean);
}
const geminiKey429 = [0, 0, 0];
const geminiKeyBlockedUntil = [0, 0, 0];

async function callGemini(it, kind, keyIdx) {
  const keys = geminiKeys();
  const idx = typeof keyIdx === 'number' ? keyIdx : 0;
  const key = keys[idx];
  if (!key) throw new Error('gemini: مفيش مفتاح');
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: kind === 'trend' ? SYS_TREND : SYS }] },
      contents: [{ role: 'user', parts: [{ text: kind === 'trend' ? trendMsg(it) : userMsg(it) }] }],
      generationConfig: { temperature: 0.85, maxOutputTokens: 600 },
    }),
    signal: AbortSignal.timeout(40000),
  });
  const raw = await res.text();
  let j = null;
  try { j = JSON.parse(raw); } catch { throw new Error('gemini: رد مش JSON'); }
  if (res.status === 429) {
    // المفتاح ده خلص: بنقفله ونكمل على المفتاح التاني أو المحرك اللي بعده
    geminiKey429[idx] = (geminiKey429[idx] || 0) + 1;
    geminiKeyBlockedUntil[idx] = Date.now() + (geminiKey429[idx] >= 3 ? GEMINI_COOLDOWN_MS : GEMINI_SHORT_COOLDOWN_MS);
    console.warn('[summary] مفتاح جيميني ' + (idx + 1) + ' ضرب حده — تحويل فوري للمفتاح/المحرك التالي');
    throw Object.assign(new Error('gemini: HTTP 429'), { waitMs: 20000 });
  }
  if (!res.ok) throw new Error('gemini: HTTP ' + res.status);
  const c = j && j.candidates && j.candidates[0] && j.candidates[0].content &&
    j.candidates[0].content.parts && j.candidates[0].content.parts.map((p) => p.text || '').join(' ');
  if (!c) throw new Error('gemini: رد فاضي');
  geminiKey429[idx] = 0;
  return c;
}

// لو مفتاح جيميني ضرب حده (429) بنحوّل مؤقتاً للمحرك المجاني التاني بدل ما الطابور يقف
const GEMINI_COOLDOWN_MS = 30 * 60 * 1000;
// 24 Dec: rotate away from a rate-limited provider at once, and pause only while
// every provider is blocked. A single 429 parks that provider for a minute; a
// repeated one parks it for the long cooldown.
const GEMINI_SHORT_COOLDOWN_MS = 60 * 1000;
const GROQ_SHORT_COOLDOWN_MS = 60 * 1000;
let limitStrikes = 0;
let pollinations429 = 0;
let pollinationsBlockedUntil = 0;
let groq429 = 0;
// آخر خطأ من Groq يبان في /health عشان مفتاح غلط أو موديل اتقفل ميتخباش ورا أصفار
let groqLastError = '';
let groqLastErrAt = 0;
let groqModel = '';
let groqBlockedUntil = 0;
function geminiDown() {
  const keys = geminiKeys();
  if (!keys.length) return true;
  return keys.every((_, i) => Date.now() < (geminiKeyBlockedUntil[i] || 0));
}
function geminiKeyUsable(i) { return !!geminiKeys()[i] && Date.now() >= (geminiKeyBlockedUntil[i] || 0); }
// أقرب لحظة يبقى فيها أي محرك متاح تاني (0 لو فيه واحد متاح دلوقتي)
function nextProviderAt() {
  if (!enginesDown()) return 0;
  const t = [];
  if (geminiOn()) geminiKeys().forEach((_, i) => { const v = geminiKeyBlockedUntil[i] || 0; if (v > Date.now()) t.push(v); });
  if (groqOn() && groqBlockedUntil > Date.now()) t.push(groqBlockedUntil);
  if (pollinationsBlockedUntil > Date.now()) t.push(pollinationsBlockedUntil);
  return t.length ? Math.min.apply(null, t) : 0;
}
function pollinationsDown() { return Date.now() < pollinationsBlockedUntil; }
function groqDown() { return Date.now() < groqBlockedUntil; }
function enginesDown() {
  const usable = [geminiOn() && !geminiDown(), groqOn() && !groqDown() && groqBudgetLeft(), !pollinationsDown()];
  return !usable.some(Boolean);
}
function geminiOn() { return ENGINE === 'gemini' || (ENGINE === 'auto' && geminiKeys().length > 0); }
function groqOn() { return !!process.env.GROQ_API_KEY; }

// حصة Groq المجانية: ١٠٠٠ طلب و٢٠٠ ألف توكن في اليوم. بنحسبها بنفسنا عشان الطابور
// ميضربش الحد ويرجع 429 من عندهم، وبنحجز هامش أمان ٥٪
const GROQ_RPD = Math.max(1, Number(process.env.GROQ_RPD || 0) || 1000);
const GROQ_TPD = Math.max(1, Number(process.env.GROQ_TPD || 0) || 200000);
const BUDGET_MARGIN = 0.95;
const BW_RESET_AT = Date.UTC(2027, 0, 1, 0, 0, 0);
function refreshMinNow() { return Math.max(3, Number(process.env.REFRESH_MINUTES || 0) || (Date.now() < BW_RESET_AT ? 120 : 30)); }
const AVG_TOK_DEFAULT = 1800; // متوسط توكنات الملخص الواحد قبل ما نقيس الحقيقي

let budgetDay = new Date().toISOString().slice(0, 10);
let groqReq = 0;
let groqTok = 0;
// ٣٠ ديسمبر: توزيع ميزانية التوكنز على اليوم — قبل كده ١٧٦ ألف توكن خلصوا في ساعة واحدة
// بعد ما الميزانية رجعت ٢:٠٠ ص، وباقي اليوم كله على gemini1. السقف اليومي زي ما هو، بس متوزّع.
let groqHourKey = '';
let groqTokHour = 0;
let tokSamples = 0;
let tokSum = 0;

function budgetReset() {
  const k = new Date().toISOString().slice(0, 10);
  if (k !== budgetDay) { budgetDay = k; groqReq = 0; groqTok = 0; tokSamples = 0; tokSum = 0; }
}
function groqReqLeft() { budgetReset(); return Math.max(0, Math.floor(GROQ_RPD * BUDGET_MARGIN) - groqReq); }
function hoursLeftToday() {
  const now = new Date();
  const minsLeft = 24 * 60 - (now.getUTCHours() * 60 + now.getUTCMinutes());
  return Math.max(1, Math.ceil(minsLeft / 60));
}
function groqTokLeft() {
  budgetReset();
  const k = new Date().toISOString().slice(0, 13);
  if (k !== groqHourKey) { groqHourKey = k; groqTokHour = 0; }
  const dailyLeft = Math.max(0, Math.floor(GROQ_TPD * BUDGET_MARGIN) - groqTok);
  // سقف الساعة = الباقي مقسوم على الساعات الفاضلة، وبحد أدنى عنصر واحد في الساعة
  const hourCap = Math.max(avgTokPerItem(), Math.ceil(dailyLeft / hoursLeftToday()));
  return Math.max(0, Math.min(dailyLeft, hourCap - groqTokHour));
}
function avgTokPerItem() { return tokSamples ? Math.round(tokSum / tokSamples) : AVG_TOK_DEFAULT; }
// كام ملخص لسه نقدر نكتبه على Groq النهاردة: الأقل بين حد الطلبات وحد التوكنات
function groqItemsLeft() { return Math.min(groqReqLeft(), Math.floor(groqTokLeft() / avgTokPerItem())); }
function groqBudgetLeft() { return groqReqLeft() > 0 && groqTokLeft() >= avgTokPerItem(); }
function minutesLeftToday() {
  const now = new Date();
  return Math.max(1, 24 * 60 - (now.getHours() * 60 + now.getMinutes()));
}
// ميزانية الدورة: جيميني لو شغال بياخد الدورة كلها، ولو مقفول بنوزّع حصة Groq على باقي اليوم
// ٣٠ ديسمبر: السقف اليومي كان بيخلص قبل الفجر (٨٠ صفحة في ساعتين ونص) وبعدها ٢١ ساعة فاضية.
// بنوزّعه على اليوم: المسموح لحد دلوقتي = حصة الساعات اللي عدّت من منتصف الليل UTC،
// وبحد أدنى صفحة كل ساعة لو فيه عناصر مستنية، وبهامش صفحة واحدة.
function dayPaced() {
  const now = new Date();
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return Math.max(1, Math.ceil(PER_DAY_MAX * mins / (24 * 60)) + 1);
}
function cycleCap() {
  let cap;
  if (!groqOn() || !groqBudgetLeft()) cap = PER_CYCLE_MAX;
  else if (geminiOn() && !geminiDown()) cap = PER_CYCLE_MAX;
  else {
    const cyclesLeft = Math.max(1, Math.ceil(minutesLeftToday() / refreshMinNow()));
    cap = Math.max(1, Math.min(PER_CYCLE_MAX, Math.floor(groqItemsLeft() / cyclesLeft)));
  }
  // ٢٤ ديسمبر: لو الدورة الأخيرة ضربت حد، بنصغّر الدورة بدل ما نوقفها.
  // بحد أدنى ٤: التصغير لـ١ كان بيحوّل الدورة لعنصر واحد وبيبطّأ النشر لخمسة في الساعة.
  if (limitStrikes > 0) cap = Math.max(4, Math.floor(cap / (limitStrikes + 1)));
  // السقف اليومي فوق كل حاجة: لو وصلنا الحد، مفيش كتابة لحد بكرة
  const left = Math.min(PER_DAY_MAX, dayPaced()) - dayWritten();
  if (left <= 0) return 0;
  return Math.min(cap, left);
}
function groqBudget() {
  budgetReset();
  return {
    day: budgetDay,
    requests: groqReq,
    tokens: groqTok,
    reqLimit: Math.floor(GROQ_RPD * BUDGET_MARGIN),
    tokLimit: Math.floor(GROQ_TPD * BUDGET_MARGIN),
    // لو Groq قافل، الرقم الحقيقي صفر: العدّاد المحلي مش دليل على إن الحصة موجودة
    itemsLeft: groqDown() ? 0 : groqItemsLeft(),
    blocked: groqDown(),
    blockedUntil: groqBlockedUntil || 0,
    avgTokens: avgTokPerItem(),
    tokLeftHour: groqTokLeft(),
    hoursLeft: hoursLeftToday(),
    model: groqModel || GROQ_MODELS()[0],
    lastError: groqLastError,
    lastErrorAt: groqLastErrAt,
  };
}

// Groq: واجهة متوافقة مع OpenAI، وحصتها المجانية أوسع بكتير من جيميني
async function callGroq(it, kind) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('groq: مفيش مفتاح');
  // موديلات Groq بتتغير: llama-3.3-70b-versatile بقى Enterprise وبيرجع 404، فبنجرب اللي بعده
  const models = GROQ_MODELS();
  let lastErr = null;
  for (const model of models) {
    try {
      const out = await groqOnce(key, model, it, kind);
      groqModel = model;
      groqLastError = '';
      return out;
    } catch (e) {
      lastErr = e;
      groqLastError = String((e && e.message) || e).slice(0, 160);
      groqLastErrAt = Date.now();
      if (!/HTTP 404|model_not_found/i.test(String((e && e.message) || ''))) throw e;
      console.warn('[summary] groq: الموديل ' + model + ' مش موجود، بنجرب اللي بعده');
    }
  }
  throw lastErr || new Error('groq: مفيش موديل شغال');
}
// Groq بيسحب للفصحى في مصطلحات الكورة، فبنفكّره إن المطلوب مصري حكائي زي باقي الموقع
const GROQ_HINT = '\n\nمهم جدًا: اكتب بالمصري الحكائي بالكامل زي باقي الموقع. ممنوع فصحى زي "هدفاً" و"مباراة" و"أعلن أن" و"اتلعبت المباراة" — قول "هدف" و"ماتش" و"أعلنوا" و"الماتش اتلعب".';
function GROQ_MODELS() {  const one = String(process.env.GROQ_MODEL || '').trim();
  if (one) return [one];
  const list = String(process.env.GROQ_MODELS || '').trim();
  if (list) return list.split(',').map((s) => s.trim()).filter(Boolean);
  return ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
}
async function groqOnce(key, model, it, kind) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: (kind === 'trend' ? SYS_TREND : SYS) + GROQ_HINT },
        { role: 'user', content: kind === 'trend' ? trendMsg(it) : userMsg(it) },
      ],
      temperature: 0.8,
      // ٢٨ ديسمبر: ٧٠٠ كان بيخلص في تفكير الموديل (reasoning) فالمحتوى بيرجع فاضي.
      // موديلات gpt-oss/qwen بتصرف توكنز على التفكير قبل الرد، فالسقف لازم يوسّع.
      max_tokens: 2000,
    }),
    signal: AbortSignal.timeout(45000),
  });
  const raw = await res.text();
  let j = null;
  try { j = JSON.parse(raw); } catch { throw new Error('groq: رد مش JSON'); }
  if (res.status === 429) {
    groq429++;
    const m = /try again in ([\d.]+)s/i.exec(String((j && j.error && j.error.message) || ''));
    const waitS = m ? Math.min(300, Math.max(20, Math.ceil(Number(m[1])))) : 60;
    groqBlockedUntil = Date.now() + waitS * 1000;
    throw Object.assign(new Error('groq: HTTP 429'), { waitMs: waitS * 1000 });
  }
  if (!res.ok) {
    const em = String((j && j.error && (j.error.message || j.error.code || j.error.type)) || '');
    const modelGone = res.status === 404 || /model|not.?found|decommission/i.test(em);
    throw new Error(modelGone ? 'groq: model_not_found ' + res.status : 'groq: HTTP ' + res.status);
  }
  const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!c) throw new Error('groq: رد فاضي');
  groq429 = 0;
  // بنحسب اللي Groq بيقوله عن استهلاكه الفعلي، مش تقديرات من عندنا
  const u = (j && j.usage) || {};
  const tok = Number(u.total_tokens || 0);
  groqReq++;
  if (tok) { groqTok += tok; groqTokHour += tok; tokSamples++; tokSum += tok; }
  return c;
}
function engine(it, kind) {
  if (geminiOn()) {
    const i = geminiKeys().findIndex((_, idx) => geminiKeyUsable(idx));
    if (i >= 0) return callGemini(it, kind, i);
  }
  if (groqOn() && !groqDown() && groqBudgetLeft()) return callGroq(it, kind);
  return callPollinations(it, kind);
}
// نفس المحرك بس بيرجع كمان مين اللي كتب النص (عشان نحجز نص المحرك البديل للمراجعة)
// سلسلة المحركات: جيميني (أعلى جودة) → Groq (حصة أوسع) → المحرك البديل
async function engineTagged(it, kind) {
  const chain = [];
  // الترتيب: جروك الاول، وبعده جيميني، والبديل في الاخر
  if (groqOn() && !groqDown() && groqBudgetLeft()) chain.push({ id: 'groq', alt: false, call: callGroq });
  if (geminiOn()) {
    geminiKeys().forEach((k, i) => {
      if (geminiKeyUsable(i)) chain.push({ id: 'gemini' + (i + 1), alt: false, call: (it2, kind2) => callGemini(it2, kind2, i) });
    });
  }
  if (!pollinationsDown()) chain.push({ id: 'alt', alt: true, call: callPollinations });
  let lastErr = null;
  for (const p of chain) {
    try {
      const text = await p.call(it, kind);
      return { text, alt: p.alt, provider: p.id };
    } catch (e) {
      lastErr = e;
      // ٢٨ ديسمبر: أي خطأ من محرك — رد فاضي، موديل مش موجود، عطل شبكة، ضرب حد — يعدّي
      // للمحرك اللي بعده على نفس الخبر. قبل كده كان أي خطأ مش 429 بيوقف السلسلة كلها،
      // ورد فاضي من Groq كان بيوقف النشر على سطر واحد قبل ما جيميني يتلمس خالص.
      // الجودة لسه محكومة بفلتر validWith، فالتعديل مش بيفتح باب لنص وحش.
      console.warn('[summary] محرك ' + p.id + ': ' + String((e && e.message) || e).slice(0, 120) + ' — بنجرب اللي بعده');
    }
  }
  throw lastErr || new Error('مفيش محرك متاح');
}

/* ---------- تنضيف وفحص ---------- */
// بيقص الجملة الأخيرة لو ناقصة (الموديل ساعات بيقطع نص في الآخر)
function tidyTail(t) {
  let x = String(t || '').trim();
  if (!x) return '';
  if (/[.!؟…]\s*$/.test(x)) return x;
  const cut = x.replace(/[^.؟!…]*$/, '').trim();
  return cut.length >= 120 ? cut : x;
}

// نفس الفحص، بس بيرجّع كمان سبب الرفض: عيب تقني في الرد (فاضي/مقطوع/مش مفهوم)
// ولا حكم على المحتوى (لغة غلط/محتوى ممنوع). الاتنين بيتعاملوا مختلفين في الإعادة.
const CONTENT_WHY = { latin: 1, explicit: 1 };
// 24 Dec: relative date words the model keeps writing even though the prompt bans them.
// Bare "اليوم" is deliberately NOT here: it is ordinary Arabic for "the day".
// Whole tokens only: "أمس" inside "أمستردام" is a city, not a date.
const REL_DATE_WORDS = ['النهاردة', 'الناردة', 'امبارح', 'أمس', 'امس', 'بكرة', 'اليومين'];
function hasRelativeDate(t) {
  const toks = String(t || '').replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/).filter(Boolean);
  return toks.some((w) => REL_DATE_WORDS.indexOf(w) >= 0);
}
function validWith(text) {
  let t = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:الملخص|ملخص)\s*[:：]\s*/u, '')
    .replace(/^["'«»\s]+|["'«»\s]+$/g, '')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return { text: '', why: 'empty' };
  // مسافة بعد علامة نهاية الجملة لو الموديل سابها ملزوقة
  t = t.replace(/([.؟!…])(?=[^\s\d.؟!…])/g, '$1 ').replace(/\s+/g, ' ').trim();
  if (/العنوان|الوصف|المقال بيقول|حسب النص|النص الأصلي/.test(t)) return { text: '', why: 'echo' };
  const ar = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const lat = (t.match(/[A-Za-z]/g) || []).length;
  // عربي قليل + لاتيني كتير = لغة غلط (حكم محتوى). عربي قليل وبس = رد مقطوع (عيب تقني).
  if (ar < 40) return { text: '', why: lat >= 40 ? 'latin' : 'too-short' };
  if (lat > ar * 0.4) return { text: '', why: 'latin' };
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 18) return { text: '', why: 'truncated' };
  if (words > 170) return { text: '', why: 'rambling' };
  if (isExplicit(t)) return { text: '', why: 'explicit' };
  if (hasRelativeDate(t)) return { text: '', why: 'relative-date' };
  if (t.length > 900) t = t.replace(/[^.؟!]*$/, '').trim() || t.slice(0, 900);
  t = tidyTail(t);
  return { text: t, why: '' };
}
function valid(text) { return validWith(text).text; }

/*
 * قاعدة التاريخ المطلق — ٣ قواعد للـmatcher، اتعلّمناها بالطريقة الصعبة (٢١ ديسمبر ٢٠٢٦):
 *
 * 1) كلمة الوقت النسبي (النهاردة / بكرة / أمس) تتحسب بس لما تكون كلمة لوحدها،
 *    مش جوه كلمة تانية. "أمس" جوه "أمستردام" مش تاريخ، ولو استبدلناها بندمّر اسم المدينة.
 * 2) أي توكن بيبدأ بـ # مايتلمسش خالص. إدخال مسافة جوه هاشتاج بيكسره
 *    (#دفعه٢٣ بقت #دفعه ٢٣ في أول دفعة، والهاشتاج ده مش موجود بعدها).
 * 3) أي توكن فيه حروف وأرقام مع بعض (زي عربي21) مايتقسمش. المسافة اللي بتتحط جوه
 *    التوكن بتغيّر اسم المصدر نفسه.
 *
 * وزيادة عليهم: لو الجملة فيها اسم شهر أو تاريخ بالفعل، بنسيبها لحد ما حد يقراها،
 * لأن الاستبدال بيطلع التاريخ مرتين. ولو الجملة فيها أكتر من كلمة وقت واحدة، برضه وقفة.
 * يوم الأسبوع المذكور في الجملة بيغلب تاريخ النشر: خبر اتكتب يوم الجمعة واتنشر السبت
 * بيقول "بكرة السبت" ويقصد السبت نفسه.
 *
 * ملاحظة: نص fallback تحت بيحسب التاريخ المطلق وقت الكتابة من تاريخ النشر، ومابيستخدمش
 * أي كلمة وقت نسبي. لو عدّلت فيه، خلي بالك من نفس القواعد.
 */
const AR_WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const AR_MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
function absDateAr(ms) {
  const d = new Date(Number(ms) || Date.now());
  return AR_WD[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + AR_MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

// لو الموديل فشل: ملخص من نص المصدر نفسه + سطر بسيط، عشان الصفحة متبقاش فاضية أبدًا
function fallback(it) {
  const ex = String(it.summary || '').replace(/\s+/g, ' ').trim();
  const src = it.source || 'المصدر';
  if (it.section === 'trend') {
    const word = String(it.title || '').trim();
    const when = absDateAr(it.publishedAt);
    const rel = (it.news || []).filter((n) => n && n.title);
    if (rel.length) {
      const relTitle = String(rel[0].title).trim().replace(/[.،,\s]+$/, '');
      const relSrc = rel[0].source || 'المصدر';
      return 'الناس بتدور على «' + word + '» بعد ما ' + relSrc + ' نشر: ' + relTitle + '.';
    }
    return 'الناس بتدور على «' + word + '» في ' + (it.countryName || 'مصر') + ' يوم ' + when + '، ولسه مفيش خبر مرتبط بيها عندنا.';
  }
  if (!ex) return 'الخبر ده لسه واصل من ' + src + '، والملخص الكامل بيتجهز. التفاصيل من المصدر تحت.';
  const end = /[.!؟…]$/.test(ex) ? '' : '.';
  return ex + end + ' التفاصيل الكاملة من ' + src + ' تحت.';
}

/* ---------- أرشيف الصفحات ---------- */
const map = new Map();       // id -> record
const dirty = new Map();     // day -> true
const editorialSkips = [];   // تعديلات محرر مااتطبقتش: بالـid والسبب، عشان تبان في health
const editorialApplied = []; // تعديلات اتطبقت على سجل مش موجود في الذاكرة
let archiveReady = false;
let saveTimer = null;

function dayKey(ts) { return new Date(ts || Date.now()).toISOString().slice(0, 10); }

function pushEditorialSkip(id, why) {
  const w = why && why.why ? String(why.why) : String(why || '');
  const named = why && why.named ? String(why.named) : '';
  const key = String(id || '') + '|' + w + '|' + named;
  if (editorialSkips.some((x) => x.key === key)) return;
  editorialSkips.push({ id: String(id || ''), why: w, named: named || undefined, key, at: Date.now() });
  while (editorialSkips.length > 60) editorialSkips.shift();
}

// ٣٠ ديسمبر: أي نداء شبكة في مسار الدورة لازم يكون ليه سقف زمني صريح، وأي نداء بيعدّي
// السقف بيتسجّل بسطر فيه المصدر والمدة والقرار (تخطي). النداء اللي من غير سقف هو أول
// مشتبه في التعليق الصامت اللي وقّف المحرك ١٥ ساعة يوم ٢٩ ديسمبر و٨٤ دقيقة يوم ٣٠.
async function fetchCapped(label, url, opts, ms) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal }));
  } catch (e) {
    const took = Date.now() - t0;
    if (e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')))) {
      console.warn('[net] ' + label + ': عدّى السقف ' + ms + 'ms (وصل ' + took + 'ms) — تخطي');
    } else {
      console.warn('[net] ' + label + ': فشل بعد ' + took + 'ms (' + String((e && e.message) || e).slice(0, 40) + ') — تخطي');
    }
    throw e;
  } finally { clearTimeout(timer); }
}

// اليوم اللي فيه السجل: من فهرس الأرشيف المنشور (بدون توكن)
async function editorialDayOf(id) {
  try {
    const r = await fetchCapped('فهرس الأرشيف', 'https://raw.githubusercontent.com/mego0423/trend-24/main/archive/index.json?v=' + Math.floor(Date.now() / 300000), { headers: { 'user-agent': 'trend-24' } }, 8000);
    if (r.ok) { const m = await r.json(); if (m && m[id]) return String(m[id]); }
  } catch (e) {}
  return '';
}

// تعديلات المحرر: بتتطبق على اللي في الذاكرة، وعلى اللي مش في الذاكرة كمان
// (بنجيب سجله من الأرشيف بالـid). اللي مش موجود في الأرشيف خالص بيتسجل كـmissing-record
// بدل ما يتساب من غير ما حد يعرف.
let editorialBusy = null;
let editorialCursor = 0;   // مكان الوقوف في تطبيق المحرر، الـpass الجاي يكمّل منه
async function applyEditorial() {
  if (editorialBusy) return editorialBusy;
  editorialBusy = (async () => {
    // بنسحب أحدث نسخة الأول (مرة كل ٥ دقايق بالكتير)، والفشل مش بيوقف حاجة
    try { await refreshEditorial(); } catch (e) {}
    let applied = 0;
    const startedAt = Date.now();
    // ٢٨ ديسمبر: الـpass كان بيبدأ دايمًا من أول المفتاح، فالمفاتيح اللي في الآخر
    // عمرها ما بتاخد دور لما الميزانية تخلص (اتقاس: 1x027pw مستني ٣٧٥ دقيقة).
    // بنلف نقطة البداية كل pass عشان الكل ياخد فرصته.
    const all = Object.entries(EDITORIAL);
    const start = all.length ? (editorialCursor % all.length) : 0;
    let finished = false;
    for (let n = 0; n < all.length; n++) {
      const idx = (start + n) % all.length;
      const [id, text] = all[idx];
      if (Date.now() - startedAt > EDITORIAL_MAX_MS) {
        // بنسجّل مكان الوقوف، فالـpass الجاي يكمّل من هنا — تقدّم مضمون مهما كانت الميزانية
        editorialCursor = idx;
        pushEditorialSkip(id, 'cycle-budget');
        finished = true;
        break;
      }
      const want = String(text || '').trim();
      if (!want) continue;
      const rec = map.get(id);
      if (rec) {
        if (String(rec.x || '').trim() === want) continue;
        const item = { title: rec.t, source: rec.s, url: rec.u, news: [] };
        const held = editorialHoldReason(item, want, rec);
        if (held) { logCheck('staleEdit', { id, title: rec.t, source: rec.s }, held); pushEditorialSkip(id, held); continue; }
        rec.x = want; rec.v = PROMPT_VERSION; rec.alt = 0; rec.editedAt = Date.now();
        map.set(id, rec);
        if (rec.d) dirty.set(rec.d, true);
        editorialApplied.push({ id, day: rec.d || '', at: Date.now(), via: 'memory' });
        while (editorialApplied.length > 20) editorialApplied.shift();
        applied++;
        continue;
      }
      // 24 Dec: the record is not in memory, so skip it. This used to fetch
      // archive/index.json and then the day file for every single id, with no
      // deadline. Skipped ids stay visible in /health as not-in-memory.
      pushEditorialSkip(id, 'not-in-memory');
    }
    if (!finished) editorialCursor = 0;   // الدورة كاملة عدّت، نبدأ من الأول تاني
    if (applied) checksDirty = true;
    return applied;
  })();
  try { return await editorialBusy; } finally { editorialBusy = null; }
}

// ٢٨ ديسمبر: تعديلات المحرر كانت بتتطبق مرة واحدة بس — جوه loadArchive عند بداية العملية.
// فأي مفتاح بيتكتب على main بعد الـrestart كان بيفضل من غير أثر على الصفحة لحد الـrestart
// اللي بعده. اتقاس ٢٨ ديسمبر: 1uv1lxe و0fhsx3s و0kvk77n اتكتبوا ١٠:٢٨Z والعملية بدأت ٠٩:٥٣Z،
// فالسجل المنشور فضل بالنص القديم (v=2، ٢٥٩ حرف) رغم إن المحرر عنده ٦٣١/٤٧٥/٦٦٨.
// بنعيد التطبيق كل دقيقة (وسحب الملف نفسه بيتحدد بـEDITORIAL_REFRESH_MS)، وبناخد حفظ
// لليوم اللي اتغيّر عشان الناشر يشوفه.
const ED_TICK_MS = Math.max(30000, Number(process.env.EDITORIAL_TICK_MS || 60000));
let lastEdTickAt = 0;
let edTickBusy = null;
async function editorialTick() {
  if (!archiveReady) return 0;                        // loadArchive بيطبقها أول مرة بنفسه
  if (Date.now() - lastEdTickAt < ED_TICK_MS) return 0;
  if (edTickBusy) return edTickBusy;
  lastEdTickAt = Date.now();
  edTickBusy = (async () => {
    const n = await applyEditorial();
    if (n) {
      console.log('[editorial] تطبيق متكرر: ' + n + ' نص من غير restart');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 15000);
    }
    return n;
  })();
  try { return await edTickBusy; } finally { edTickBusy = null; }
}
let edTimer = null;
function startEditorialTicker() {
  if (edTimer) return;
  edTimer = setInterval(() => { editorialTick().catch(() => {}); }, ED_TICK_MS);
  if (edTimer.unref) edTimer.unref();
}

let archiveLoading = null;
async function loadArchive() {
  if (archiveReady) return;
  // كذا طلب في نفس اللحظة بعد restart ميضربوش نفس قراءات GitHub
  if (archiveLoading) return archiveLoading;
  archiveLoading = (async () => {
  await loadCounters();
  if (!store.durable || !store.durable().configured) { archiveReady = true; return; }
  try {
    const files = await store.ghList('articles');
    const days = (files || [])
      .map((f) => String(f.name || '').replace(/\.json$/, ''))
      .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n))
      .sort()
      .slice(-KEEP_DAYS);
    for (const d of days) {
      const got = await store.ghGetFile('articles/' + d + '.json');
      if (!got || !got.text) continue;
      try {
        const obj = JSON.parse(got.text);
        Object.keys(obj).forEach((id) => { if (!map.has(id)) map.set(id, obj[id]); });
      } catch {}
    }
    // تعديلات المحرر بتتطبق على السجل نفسه وقت التحميل، مش بس لما العنصر يعدي
    // دورة جديدة. العنصر اللي خرج من الفيد كان تعديله بيضيع للأبد.
    const ed = await applyEditorial();
    if (ed) { console.log('[articles] تعديلات محرر اتطبقت على ' + ed + ' صفحة'); checksDirty = true; }
    console.log('[articles] اتقرأ ' + map.size + ' صفحة من الأرشيف');
  } catch (e) {
    console.warn('[articles] قراءة الأرشيف فشلت: ' + e.message);
  }
  archiveReady = true;
  startEditorialTicker();
  })();
  try { await archiveLoading; } finally { archiveLoading = null; }
}

function scheduleSave(day) {
  dirty.set(day, true);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 15000);
}

let flushing = false; // حارس: مفيش فلاشينج بيبدأ قبل ما اللي قبله يخلص
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    if (!store.durable || !store.durable().configured) { dirty.clear(); return; }
    if (checksDirty && store.ghPutFile) {
      checksDirty = false;
      try {
        await store.ghPutFile('counters.json', JSON.stringify({ since: countersSince, updatedAt: Date.now(), counts: checks, samples: checkSamples, badLinkSamples, thinSamples, budget: { day: budgetDay, req: groqReq, tok: groqTok, samples: tokSamples, sum: tokSum, hour: groqHourKey, hourTok: groqTokHour } }, null, 1), 'counters');
      } catch (e) { checksDirty = true; console.warn('[check] counters: ' + e.message); }
    }
    for (const day of Array.from(dirty.keys())) {
      dirty.delete(day);
      const obj = {};
      for (const [id, rec] of map) if (rec.d === day) obj[id] = rec;
      try {
        // merge: لو حد تاني كتب نفس اليوم في نفس اللحظة، بنكتب الاتحاد مش نسختنا فوقه
        const res = await store.ghPutFile('articles/' + day + '.json', JSON.stringify(obj), undefined, { merge: true });
        if (res && res.merged && res.text) {
          try {
            const mergedObj = JSON.parse(res.text);
            for (const id of Object.keys(mergedObj)) {
              const cur = map.get(id);
              const next = mergedObj[id];
              if (!cur || Number((next && next.at) || 0) > Number((cur && cur.at) || 0)) map.set(id, next);
            }
          } catch (e) { console.warn('[articles] دمج: ' + e.message); }
        }
      } catch (e) {
        console.warn('[articles] حفظ ' + day + ' فشل: ' + e.message);
        dirty.set(day, true);
      }
    }
  } finally {
    flushing = false;
    // لو لسه فيه حاجة متسخة اتكتبت أثناء الفلاش، نسلّح المؤقت تاني بدل ما نستنى حدث خارجي
    if (dirty.size || checksDirty) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 15000); }
  }
}

function record(it, text, section, alt) {
  const id = it.id || itemId(it.url);
  const prev = map.get(id);
  // المصدر بيتثبّت أول مرة: النص اتكتب من المصدر ده، ولو الفيد غيّر مصدره بعدين
  // الصفحة لازم تفضل تنسب التفسير للمصدر اللي اتكتب منه فعلًا
  const pinned = prev && prev.s ? prev.s : String(it.source || '');
  // نفس الحكاية للينك المصدر: لو الفيد غيّر لينك نفس العنصر، اللينك المثبّت هو
  // اللي يفضل مع الاسم، عشان الاسم والزرار ما يختلفوش أبدًا
  const pinnedUrl = prev && prev.u ? prev.u : String(it.url || '');
  // عنوان المقال المرجعي: النص مكتوب منه، فبيتثبت معاه زي اللينك والاسم.
  // (٢٣ ديسمبر — مطلوب من عامل الملخصات عشان يقدر يقيس صفوف "النص بيحكي مقال تاني"
  // بدل ما يقدّرها؛ مش بيتعرض في الفيد، ده سجل أرشيف بس.)
  const pinnedAnchor = (prev && prev.a) || String((it.anchor && it.anchor.title) || '');
  const rec = {
    d: (prev && prev.d) || dayKey(),
    t: String(it.title || '').slice(0, 300),
    u: pinnedUrl,
    s: pinned,
    a: String(pinnedAnchor || '').slice(0, 300),
    i: String(it.image || ''),
    p: it.publishedAt || 0,
    sec: section || it.section || 'news',
    x: String(text || ''),
    v: PROMPT_VERSION,
    alt: alt ? 1 : 0,
    at: Date.now(),
  };
  map.set(id, rec);
  scheduleSave(rec.d);
  return rec;
}

function get(id) { return map.get(String(id || '')) || null; }

function recent(limit) {
  const all = Array.from(map.values()).sort((a, b) => (b.p || b.at || 0) - (a.p || a.at || 0));
  return all.slice(0, limit || 100);
}

// نفس recent بس بترجّع الـ id مع كل سجل: الـ id هو مفتاح الماب مش حقل جوه السجل،
// فأي حد بيقرأ recent ويستنى r.id كان بيسقط كل صفحات الأرشيف
function recentIds(limit) {
  const all = Array.from(map.entries())
    .map(([id, r]) => Object.assign({ id }, r))
    .sort((a, b) => (b.p || b.at || 0) - (a.p || a.at || 0));
  return all.slice(0, limit || 100);
}

// هل الصفحة مسموح تظهر بالنسبالي؟ (نفس قواعد اللوحة: مخفي، كلمات محجوبة، مصدر محجوب)
function visible(rec, cfg) {
  if (!rec) return false;
  if (rec.alt && !ALT_PUBLISH) return false; // نص المحرك البديل مستني مراجعة
  cfg = cfg || {};
  const hidden = new Set(cfg.hiddenItems || []);
  const blockedSrc = new Set(cfg.blockedSources || []);
  const kind = rec.sec === 'games' ? 'gamenews' : rec.sec === 'worldnews' ? 'worldnews' : rec.sec === 'social' ? 'social' : rec.sec === 'facebook' ? 'facebook' : 'news';
  if (hidden.has(kind + '|' + String(rec.t || '').trim())) return false;
  if (blockedSrc.has(rec.s)) return false;
  if (isExplicit(rec.t, cfg.blockedWords || [])) return false;
  if (isExplicit(rec.x, cfg.blockedWords || [])) return false;
  return true;
}

/* ---------- بوابة الرقة (٢١ ديسمبر) ----------
 * الصفحات اللي كنا بنخفيها تاني يوم (سطر وهاشتاج ولينك، أو نص مش بيقول حاجة،
 * أو نص مش بيسمّي المصدر اللي اللابل بيعرضه) مالهاش لازمة تتنشر من الأول.
 * البوابة دي بتسيبها في الطابور بدل ما تتنشر، وبعد ٣ محاولات بتسقطها.
 */
function outletInText(text, it) {
  const raw = String((it && it.source) || '').replace(/^الخبر من\s*/, '').trim();
  if (!raw) return true; // مفيش مصدر معلن: مش بنحجب
  const t = normName(text);
  const s = normName(raw);
  if (s && t.includes(s)) return true;
  const first = s.split(/\s+/)[0];
  if (first && first.length >= 3 && t.includes(first)) return true;
  return false;
}

// مصدر إكس أو عنوان بهاشتاج: مفيش صفحة أبدًا، مهما كتب المحرك
function isXItem(it) {
  // مصدر إكس أو عنوان هاشتاج ممنوع... إلا لو العنصر معاه مقال عربي حقيقي بيتكلم عنه.
  // ساعتها الهاشتاج بيبقى المُحرّض والمقال هو المصدر، وده الطريق الوحيد المسموح.
  const anchorTitle = String((it && it.anchor && it.anchor.title) || '');
  const anchorUrl = String((it && it.anchor && it.anchor.url) || '');
  const realArabic = !!(anchorUrl && /[\u0600-\u06FF]/.test(anchorTitle));
  if (realArabic) return false;
  const src = String((it && it.source) || '');
  if (/إكس|تويتر|(^|\W)(x|twitter)(\W|$)/i.test(src)) return true;
  const title = String((it && it.title) || '').trim();
  if (title.startsWith('#')) return true;
  return false;
}

// أسماء ممنوعة من النشر مؤقتًا: مفيش صفحة بأي صياغة لحد ما يبقى فيه تأكيد رسمي.
// محمد منير: الأخبار متضاربة (وفاة من ناحية، نفي وإنه في حالة حرجة من ناحية تانية)،
// وأي نشر في اتجاه منها غلطة بتكلّف أكتر من أي تأخير. القائمة قابلة للتوسيع بسطر واحد.
const HOLD_NAMES = [
  { re: /محمد\s*منير|(^|[\s،.:"«»])منير([\s،.:"«»]|$)|mounir/i, why: 'hold-mounir' },
];

function holdReason(it) {
  if (!it) return '';
  const hay = [it.title, it.summary, it.body, it.art].map((x) => String(x || '')).join(' ');
  for (const h of HOLD_NAMES) if (h.re.test(hay)) return h.why;
  return '';
}

function thinReason(text, it) {
  const t = String(text || '').trim();
  if (!t) return 'empty';
  if (isXItem(it)) return 'x-source';
  const held = holdReason(it);
  if (held) return held;
  const noTags = t.replace(/#[^\s#]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (noTags.length < minChars()) return 'short'; // ٢٥ ديسمبر: الحد اتظبط على ٣٥٠، وبيبقى ٣٠٠ لو النهاردة لسه قل عن ٢٠ صفحة
  if (!/[.؟!…]/.test(noTags)) return 'no-sentence';
  return '';
}

/* ---------- الطابور ---------- */
const queue = [];
const queued = new Set();
const rejected = new Set(); // ترند اتكتب عنه كلام مش مبني على مصادره: مش بنعيد المحاولة عليه
let busy = false;
let lastAt = 0;
const stats = { done: 0, failed: 0, queued: 0, heldNoBody: 0 };
// صفوف اتأجلت لأن نص المقال الأصلي مش متاح: مش بنعيد المحاولة عليها كل دورة
const bodyMiss = new Map();
// ٢٩ ديسمبر: سقف ٣ محاولات لنص المقال. بعده العنصر بيتحط جانبًا بدل ما يلف في
// الطابور كل ٢٠ دقيقة وياخد ٩ ثواني كل مرة من غير ما يتقدم.
const bodyTries = new Map();
const BODY_MAX_TRIES = Math.max(1, Number(process.env.SUMMARY_BODY_TRIES || 0) || 3);
const thinMiss = new Map(); // كام مرة النص طلع رقيق: بعد ٣ بنسقط العنصر
const techMiss = new Map(); // كام مرة الرد فشل فنياً (فاضي/مقطوع): محاولة تانية واحدة بس

// نص المقال الأصلي: لازم يكون فيه كلام حقيقي، مش عنوان ولا وصف سطر واحد
function bodyUsable(body) {
  const t = String(body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= 180;
}

// المادة اللي التفسير هيتكتب منها: نص المقال الأصلي بس.
// مقتطف الـRSS مش بديل: لو نص المقال مش متاح، مفيش تفسير جديد (قاعدة أحمد)
function materialOk(it) {
  return bodyUsable(it && it.body);
}

// ---------- فحوصات النشر ----------
// لينك المقال المرجعي: لازم يكون مقال حقيقي، مش صفحة تاج ولا قسم ولا بحث ولا لينك تحويل من جوجل
function isRealArticleUrl(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\//i.test(s)) return false;
  let u;
  try { u = new URL(s); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let path = u.pathname || '/';
  try { path = decodeURIComponent(path); } catch {}
  const q = (u.search || '').toLowerCase();
  if (host === 'news.google.com' || host === 'news.googleusercontent.com') return false;
  if (path === '/' || path === '') return false;
  if (/\/tags?(\/|$)/i.test(path)) return false;
  if (/tag=/i.test(q)) return false;
  if (/\/(search|category|categories|section|sections|topic|topics)(\/|$)/i.test(path)) return false;
  if (/(^|&)(q|s|query|search)=/.test(q)) return false;
  return true;
}

// صفحة بحث أو تاج أو قسم: مش مقال بأي قراءة، والحكم عليها ميكانيكي.
// دي الحالة الوحيدة اللي badLink بيحجز فيها العنصر (قرار ٢٢ ديسمبر).
function isSearchPageUrl(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\//i.test(s)) return false;
  let u;
  try { u = new URL(s); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let path = u.pathname || '/';
  try { path = decodeURIComponent(path); } catch {}
  const q = (u.search || '').toLowerCase();
  if (/^(x|twitter)\.com$/.test(host) && /^\/search(\/|$)/i.test(path)) return true;
  if (/\/(search|tag|tags|category|categories|section|sections|topic|topics)(\/|$)/i.test(path)) return true;
  if (/(^|&)(q|s|query|search|tag)=/.test(q)) return true;
  return false;
}

const STOPWORDS = new Set(['اليوم', 'النهاردة', 'برنامج', 'مباراة', 'ضد', 'في', 'من', 'على', 'عن', 'مع', 'الى', 'إلى', 'كأس', 'دوري', 'خبر', 'أخبار', 'بعد', 'قبل', 'حول', 'بين']);
function topicMatch(text, it) {
  const t = String(text || '');
  const words = (s, min) => String(s || '').split(/[\s،.,:;؟!()"'«»\-–]+/).filter((w) => w.length >= min && !STOPWORDS.has(w));
  if (words((it && it.title) || '', 3).some((w) => t.includes(w))) return true;
  return words((it && it.anchor && it.anchor.title) || '', 4).some((w) => t.includes(w));
}

// سجل أسماء المصادر المعروفة: من أرشيفنا نفسه (مش قايمة خارجية)
let outletRegistry = null;
let outletRegistrySize = -1;
// أسماء المصادر الكبيرة معروفة من غير ما نستنى الأرشيف يتحمل،
// عشان فحص "نص بيذكر مصدر تاني" يشتغل من أول ثانية بعد أي restart
const BASE_OUTLETS = [
  'اليوم السابع', 'الشروق', 'الأهرام', 'المصري اليوم', 'صدى البلد', 'البيان',
  'الجزيرة نت', 'سكاي نيوز عربية', 'مونت كارلو الدولية', 'يلاكورة',
  'بي بي سي عربي', 'CNN عربي', 'روسيا اليوم', 'رويترز', 'أسوشيتد برس', 'فرانس برس',
  'العين الإخبارية', 'الشرق الأوسط', 'سيدتي', 'مصراوي', 'الوفد', 'عكاظ',
  'بوابة أخبار اليوم', 'القاهرة 24', 'الاتحاد', 'الخليج',
];
// القنوات والمنصات مش مصادر: beIN وSSC وMBC وأون سبورت مش "مصدر تاني" لما النص يذكرهم،
// لأن الصفحة نفسها بتقول الماتش على beIN. لازم يتشالوا من مجموعة المصادر قبل الفحص.
const NOT_OUTLET = /^(be ?in|bein|ssc|mbc|on ?sport|al ?kass|alkass|dubai ?sports?|abu ?dhabi ?sports?|shahid|netflix|spotify|youtube|tiktok|instagram|facebook|twitter|^x$|google|wikipedia|steam|twitch)\b/i;
const NOT_OUTLET_AR = /^(بي ?إن|بي ان|إس ?إس ?سي|ام ?بي ?سي|إم ?بي ?سي|أون ?سبورت|اون ?سبورت|الكأس|قنوات الكاس|دبي الرياضية|أبوظبي الرياضية|ابوظبي الرياضية|شاهد|نتفليكس|يوتيوب|جوجل|ويكيبيديا)/;
function isRealOutlet(name) {
  const raw = String(name || '').trim();
  if (!raw) return false;
  const n = normName(raw);
  if (NOT_OUTLET.test(n) || NOT_OUTLET_AR.test(raw)) return false;
  return true;
}

function knownOutlets() {
  if (outletRegistry && outletRegistrySize === map.size) return outletRegistry;
  const set = new Set(BASE_OUTLETS.filter(isRealOutlet));
  for (const r of map.values()) if (r && r.s && isRealOutlet(r.s)) set.add(String(r.s).trim());
  outletRegistry = set;
  outletRegistrySize = map.size;
  return set;
}
const CITE_PHRASES = ['حسب', 'وفق', 'وفقًا', 'وفقا', 'نقلا', 'نقلًا', 'بحسب', 'كما نشر', 'كما ذكر', 'كما قالت', 'كما أكد', 'ذكرت', 'أفادت', 'قالت', 'أعلنت', 'كشف', 'أوضحت'];
function citedName(text, name) {
  const t = String(text || '');
  const esc = String(name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!esc) return false;
  for (const ph of CITE_PHRASES) {
    const re = new RegExp(ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]{0,18}?' + esc, 'i');
    if (re.test(t)) return true;
  }
  return false;
}

function otherOutletNamed(text, it) {
  const tl = normName(text);
  const anchor = normName((it && it.source) || '');
  // ١ يناير (قرار المرجع): القائمة صريحة ومكتوبة في الكود (BASE_OUTLETS)، مش أي اسم
  // علم. قبل كده كنا بنضم كل مصدر ظاهر في الأرشيف، فمصادر مش منافذ (OpenAI، Roblox،
  // أسماء شركات/مواضيع) كانت بتحجز التصحيحات — اتقاس على 0a32mdk: «names-other-outlet»
  // والاسم المقبوض عليه Roblox نفسه، والتصحيح قعد ٣٦٤ دقيقة من غير ما ينشر.
  const list = new Set(BASE_OUTLETS.filter(isRealOutlet));
  for (const n of ((it && it.news) || [])) if (n && n.source && isRealOutlet(n.source)) list.add(String(n.source).trim());
  for (const name of list) {
    const n = normName(String(name));
    if (!n || n.length < 4) continue;
    if (n === anchor || n.includes(anchor) || anchor.includes(n)) continue;
    if (attributedName(text, n)) return String(name);
  }
  return '';
}

// أول جملة عن البحث نفسه: "الناس بتدور على كلمة..." / "الكلمة داخلة الترند..."
// ده مش منع نشر، ده عدّاد: بنقيسه عشان يبان في التقرير بدل ما نلاقيه بالقراية.
const SEARCH_OPENING = [
  /(بتدور|بيدور|بيدوروا|بيدورو|تيدور|يدور|بيسألوا|بيبحثوا)\s*(على|عن|عليها|عليه)/,
  /(أكتر|اكتر)\s*الكلمات\s*بحث/,
  /مؤشر\s*(ال)?بحث/,
  /(الكلمة|الكلمه)\s*(دي|ده)\s*(من|بقت|بقي)/,
  /حجم\s*(ال)?بحث/,
];
// بنبص على أول مقطع بس (لحد أول فاصلة أو نقطة)، عشان جملة زي
// "الإسكندرية رفعت الطوارئ، والكلمة دخلت الترند" متتحسبش فتح بجملة بحث.
function searchOpening(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  const m = t.match(/^[^.؟!…،,\n]{0,120}/);
  const first = (m ? m[0] : t.slice(0, 120)).trim();
  if (first.split(/\s+/).length < 2) return '';
  for (const re of SEARCH_OPENING) if (re.test(first)) return first;
  return '';
}

// تعديل محرر (editorial.json) بيتحط على الصفحة زي أي نص تاني: لازم يكون عن نفس المصدر
// اللي الصفحة بتذيعه دلوقت، وميكونش اتكتب قبل ما الصفحة تتحرك لمصدر تاني.
// من غير الفحص ده، تعديل صح وقت كتابته بيتنشر على مصدر مختلف ويبقى غلط.
function editorialHoldReason(it, text, rec) {
  const named = otherOutletNamed(text, it);
  if (named) return { why: 'names-other-outlet', named };
  const pinned = String((rec && rec.u) || '');
  const live = String((it && it.url) || '');
  if (pinned && live && pinned !== live) return { why: 'anchor-moved', pinned, live };
  return null;
}

// عدادات الفحوصات + أمثلة محفوظة للتقرير
const checks = { badLink: 0, otherOutletCited: 0, otherOutletBare: 0, offTopic: 0, thin: 0, staleEdit: 0, searchOpening: 0 };
const checkSamples = [];
const badLinkSamples = []; // عينات badLink لوحدها، عشان الـ60 عينة العامة بتتملى بالعدادات التانية
const badLinkHold = new Map(); // عناصر محجوزة لأن لينكها مش مقال (حاجز من ٢٢ ديسمبر)
const thinSamples = []; // وعينات بوابة الرقة كمان، عشان نعرف السبب لكل واحدة
const searchSamples = [];
const staleSamples = []; // تعديلات محرر قديمة اتوقفت: الصفحة اتحركت من تحت صاحبها
let checksDirty = false;
let countersLoaded = false;
let countersSince = Date.now();
// العدادات بتتحفظ في ريبو الحالة وبتترجع عند التشغيل، عشان ما تتصفّرش مع كل restart
async function loadCounters() {
  if (countersLoaded) return;
  countersLoaded = true;
  if (!store.durable || !store.durable().configured) return;
  try {
    const f = await store.ghGetFile('counters.json');
    if (!f || !f.text) return;
    const j = JSON.parse(f.text) || {};
    if (j.counts) {
      checks.badLink = j.counts.badLink || 0;
      checks.otherOutletCited = j.counts.otherOutletCited || 0;
      checks.otherOutletBare = j.counts.otherOutletBare || j.counts.otherOutlet || 0;
      checks.offTopic = j.counts.offTopic || 0;
      checks.thin = j.counts.thin || 0;
    }
    if (Array.isArray(j.samples)) for (const x of j.samples.slice(0, 60)) if (checkSamples.length < 60) checkSamples.push(x);
    if (Array.isArray(j.badLinkSamples)) for (const x of j.badLinkSamples.slice(0, 12)) badLinkSamples.push(x);
    if (Array.isArray(j.thinSamples)) for (const x of j.thinSamples.slice(0, 15)) thinSamples.push(x);
    if (j.budget && j.budget.day === new Date().toISOString().slice(0, 10)) {
      // استهلاك Groq بيترجع مع الـrestart: من غير كده العدّاد بيقول حصة موجودة وهي خلصانة
      groqReq = Number(j.budget.req) || 0;
      groqTok = Number(j.budget.tok) || 0;
      groqHourKey = String(j.budget.hour || '');
      groqTokHour = Number(j.budget.hourTok) || 0;
      tokSamples = Number(j.budget.samples) || 0;
      tokSum = Number(j.budget.sum) || 0;
      console.log('[budget] Groq restored: ' + groqReq + ' req / ' + groqTok + ' tok');
    }
    if (j.since) countersSince = j.since;
    console.log('[check] counters restored: ' + JSON.stringify(checks));
  } catch (e) {
    console.warn('[check] counters load: ' + e.message);
  }
}
function logCheck(kind, it, extra) {
  checks[kind] = (checks[kind] || 0) + 1;
  if (kind === 'searchOpening' && searchSamples.length < 10) {
    searchSamples.push(Object.assign({ kind, id: (it && it.id) || '', label: String((it && it.source) || ''), title: String((it && it.title) || '').slice(0, 80), at: Date.now() }, extra || {}));
  }
  if (kind === 'staleEdit' && staleSamples.length < 200) {
    staleSamples.push(Object.assign({ kind, id: (it && it.id) || '', label: String((it && it.source) || ''), title: String((it && it.title) || '').slice(0, 80), at: Date.now() }, extra || {}));
  }
  if (kind === 'thin') {
    // نافذة متحركة: آخر 15، مش أول 15. الأول-15 كانت بتتجمد فتخفي أي سبب جديد.
    thinSamples.push(Object.assign({ kind, id: (it && it.id) || '', label: String((it && it.source) || ''), title: String((it && it.title) || '').slice(0, 80), at: Date.now() }, extra || {}));
    while (thinSamples.length > 15) thinSamples.shift();
  }
  if (kind === 'badLink' && badLinkSamples.length < 12) {
    badLinkSamples.push(Object.assign({ kind, id: (it && it.id) || '', label: String((it && it.source) || ''), title: String((it && it.title) || '').slice(0, 80), at: Date.now() }, extra || {}));
  }
  if (checkSamples.length < 60) {
    checkSamples.push(Object.assign({
      kind,
      id: (it && it.id) || '',
      label: String((it && it.source) || ''),
      title: String((it && it.title) || '').slice(0, 80),
      at: Date.now(),
    }, extra || {}));
  }
  checksDirty = true;
}

function enqueue(it, section, kind) {
  const id = it.id || itemId(it.url);
  const have = map.get(id);
  if (have && have.x && (have.v || 0) >= PROMPT_VERSION) return;
  if (queued.has(id) || rejected.has(id) || queue.length >= MAX_QUEUE) return;
  const missAt = bodyMiss.get(id);
  if (missAt && Date.now() - missAt < 20 * 60 * 1000) return; // نص المقال مش بييجي: بنستنى قبل ما نعيد
  queued.add(id);
  queue.push({
    id, section, kind: kind || 'news',
    it: {
      title: it.title, summary: it.summary, source: it.source, url: it.url, image: it.image,
      publishedAt: it.publishedAt, body: it.body, news: it.news, countryName: it.countryName,
      trafficLabel: it.trafficLabel, section: section || it.section,
      anchor: it.anchor, sourceUrl: it.sourceUrl,
    },
  });
  stats.queued = queue.length;
}

const PER_CYCLE_MAX = Math.max(1, Number(process.env.SUMMARY_PER_CYCLE || 0) || 16);
// سقف يومي: من ~٧٥٠ صفحة في اليوم لـ٤٠-٨٠. العد من سجلات النهاردة في الذاكرة.
const PER_DAY_MAX = Math.max(1, Number(process.env.SUMMARY_PER_DAY || 0) || 80);
function dayWritten() {
  const d = dayKey();
  let n = 0;
  for (const rec of map.values()) if (rec && rec.d === d && rec.x && (rec.v || 0) >= PROMPT_VERSION) n++;
  return n;
}
// الحد الأدنى لطول الشرح: ٣٥٠ حرف، وبينزل ٣٠٠ لو النهاردة لسه مفيش ٢٠ صفحة بالمعيار الجديد
function minChars() {
  return dayWritten() < 20 ? 300 : 350;
}
let lastPauseLog = 0;

// ٢٩ ديسمبر: القفل (busy) كان ممكن يفضل مقفول لو عنصر علّق، فيوقف كل الملخصات
// لحد ريستارت. بعد ٣ دقايق على نفس العنصر القفل بيتفك لوحده، العنصر يترجع للطابور،
// والدورة القديمة بتلغي نفسها (pumpGen) عشان مايبقاش فيه دورتين بيكتبوا مع بعض.
const PUMP_ITEM_MAX_MS = Math.max(60000, Number(process.env.SUMMARY_ITEM_MAX_MS || 0) || 180000);
let pumpGen = 0;
let inFlight = null;
let inFlightTimer = null;
function releaseStuckPump(gen, job) {
  if (gen !== pumpGen || inFlight !== job) return;
  const src = (job.it && (job.it.source || job.it.url)) || '';
  console.warn('[pump] قفل مفتوح: ' + job.id + ' (' + (job.section || '?') + ' | ' + src + ') قعد أكتر من ' +
    Math.round(PUMP_ITEM_MAX_MS / 1000) + ' ثانية — العنصر رجع للطابور والقفل اتفك');
  inFlight = null;
  queue.unshift(job);
  queued.add(job.id);
  pumpGen++;
  busy = false;
  stats.queued = queue.length;
}

async function pump() {
  if (busy) return;
  busy = true;
  const gen = ++pumpGen;
  // تعديلات المحرر الجديدة تتطبق كل دورة، حتى لو ميزانية الدورة صفر
  try { await editorialTick(); } catch (e) { console.warn('[editorial] tick: ' + e.message); }
  let written = 0;
  let pausedByLimit = false;
  // نخلط الترندات مع الأخبار عشان ميزانية الدورة تخدم الاتنين
  if (queue.length > 1) {
    const trends = queue.filter((j) => j.kind === 'trend');
    const rest = queue.filter((j) => j.kind !== 'trend');
    const mixed = [];
    while (trends.length || rest.length) {
      if (trends.length) mixed.push(trends.shift());
      if (rest.length) mixed.push(rest.shift());
    }
    queue.length = 0;
    mixed.forEach((j) => queue.push(j));
  }
  try {
    while (queue.length) {
      if (gen !== pumpGen) break; // اتلغت (عنصر علّق والقفل اتفك) — نسيب الدورة الجديدة تكمل
      // ميزانية الدورة: بنوزّع الشغل على مدار اليوم بدل ما نحرق حد المفتاح في أول دقيقة
      const cap = cycleCap();
      if (written >= cap) {
        console.log('[summary] خلصت ميزانية الدورة (' + written + '/' + cap + ')، ' + queue.length + ' مستني الدورة الجاية');
        break;
      }
      if (enginesDown()) {
        // المحركين وصلوا حدهم: بنوقف لحد الدورة الجاية بدل ما نضرب الطلبات على الفاضي
        if (Date.now() - lastPauseLog > 5 * 60 * 1000) {
          lastPauseLog = Date.now();
          console.warn('[summary] المحركين وصلوا حدهم (جيميني ' + (geminiDown() ? 'مقفول' : 'شغال') +
            ' / البديل ' + (pollinationsDown() ? 'مقفول' : 'شغال') + ') — ' + queue.length + ' ملخص مستني');
        }
        break;
      }
      // المسافة بين العناصر على حسب المحرك اللي خدم اخر عنصر
      const gapMs = lastProvider.startsWith('gemini') ? GAP_MS
        : lastProvider === 'groq' ? GROQ_GAP_MS
        : lastProvider === 'alt' ? ALT_GAP_MS
        : (geminiOn() && !geminiDown() ? GAP_MS : 2000);
      const gap = Math.max(0, gapMs - (Date.now() - lastAt));
      if (gap) await sleep(gap);
      const job = queue.shift();
      queued.delete(job.id);
      lastAt = Date.now();
      inFlight = job;
      clearTimeout(inFlightTimer);
      inFlightTimer = setTimeout(() => releaseStuckPump(gen, job), PUMP_ITEM_MAX_MS);
      let text = '';
      let lastErr = null;
      if (!job.it.body) {
        try { job.it.body = await articleText(job.it.url); } catch {}
      }
      // قاعدة أحمد: مفيش تفسير جديد من غير نص المقال الأصلي
      if (!materialOk(job.it)) {
        stats.heldNoBody = (stats.heldNoBody || 0) + 1;
        const n = (bodyTries.get(job.id) || 0) + 1;
        bodyTries.set(job.id, n);
        if (n >= BODY_MAX_TRIES) {
          rejected.add(job.id);
          bodyMiss.delete(job.id);
          console.warn('[summary] اتساب جانبًا ' + job.id + ': مفيش نص للمقال بعد ' + n + ' محاولات');
        } else {
          bodyMiss.set(job.id, Date.now());
          console.warn('[summary] اتأجل ' + job.id + ': نص المقال الأصلي مش متاح (محاولة ' + n + '/' + BODY_MAX_TRIES + ')');
        }
        continue;
      }
      bodyMiss.delete(job.id);
      bodyTries.delete(job.id);
      // حاجز: لينك المقال المرجعي لازم يكون مقال حقيقي (قبل ما نصرف أي طلب على المحرك)
      const refUrl = (job.it.anchor && job.it.anchor.url) || job.it.sourceUrl || job.it.url;
      // قسم إكس لينكه بحث على إكس بالتصميم، فمش داخل في الفحص
      // قرار ٢٢ ديسمبر: badLink بقى حاجز مش عداد، بس للحالة الميكانيكية بس:
      // صفحة بحث/تاج/قسم (زي x.com/search) — دي مش مقال بأي قراءة، مفيش تقدير فيها.
      // لينك ملفوف من جوجل نيوز (news.google.com/rss/articles) مش داخل هنا: المقال
      // اللي وراه حقيقي، فبيفضل متعدّد مش محجوز عشان الحاجز ما يبلعش أخبار حقيقية.
      if (job.kind !== 'social' && !isRealArticleUrl(refUrl)) {
        const searchPage = isSearchPageUrl(refUrl);
        logCheck('badLink', job.it, { url: String(refUrl).slice(0, 200), held: searchPage ? 1 : 0 });
        if (searchPage) {
          badLinkHold.set(job.id, Date.now());
          stats.heldBadLink = (stats.heldBadLink || 0) + 1;
          console.warn('[check] ' + job.id + ': لينك بحث/تاج مش مقال — اتحجز ومش هينشر');
          continue;
        }
        console.warn('[check] ' + job.id + ': لينك المقال ملفوف — ' + String(refUrl).slice(0, 120));
      }
      let usedAlt = false;
      let usedProvider = '';
      for (let attempt = 0; attempt < 3 && !text; attempt++) {
        try {
          const got = await engineTagged(job.it, job.kind);
          text = got.text;
          usedAlt = got.alt;
          usedProvider = got.provider || (got.alt ? 'alt' : 'gemini');
        } catch (e) {
          lastErr = e;
          if (e.waitMs) lastAt = Date.now() + Math.max(0, e.waitMs - GAP_MS);
          const transient = /HTTP (429|500|502|503|504)|timeout|fetch failed|network/i.test(String(e.message || ''));
          if (attempt < 2 && transient) { await sleep(4000 + attempt * 4000); continue; }
          break;
        }
      }
      if (!text) {
        const limitErr = /429|FREE_LIMIT/i.test(String((lastErr && lastErr.message) || ''));
        // ٢٤ ديسمبر: 429 مش فشل عنصر — ده حد معدل. بنعدّه وقفة مش فشل عشان العدّاد
        // يقول الحقيقة، وبنحفظ أقرب لحظة يبقى فيها محرك متاح.
        if (!limitErr) {
          stats.failed++;
          metrics.bump('engineFail', 'error');
        } else {
          // الحد المعدل بيتحسب في عدّاد النوع (عشان يفضل ظاهر) بس مش في failed
          metrics.bump('engineFail', 'limit');
        }
        console.warn('[summary] ' + (lastErr && lastErr.message ? lastErr.message : 'فشل'));
        if (limitErr) {
          // المحركين واصلين حدهم: بنرجّع الشغل للطابور بدل ما نرميه ونضرب طلبات على الفاضي
          queue.unshift(job);
          queued.add(job.id);
          pausedByLimit = true;
          limitStrikes++;
          stats.resumeAt = nextProviderAt();
          metrics.bump('pauses');
          if (Date.now() - lastPauseLog > 5 * 60 * 1000) {
            lastPauseLog = Date.now();
            console.warn('[summary] وقف مؤقت بسبب حد المحركين — ' + queue.length + ' ملخص مستني');
          }
          break;
        }
        continue;
      }
      const vr = validWith(text);
      let ok = vr.text;
      // تصنيف الرفض: عيب تقني في الرد ولا حكم على المحتوى
      let rejectKind = ok ? '' : (CONTENT_WHY[vr.why] ? 'content' : 'technical');
      if (ok && job.kind === 'trend' && !groundedTrendStrict(ok, job.it)) { ok = ''; rejectKind = 'content'; }
      // عدادات بس (٤٨ ساعة): مش بتمنع النشر
      if (ok) {
        const other = otherOutletNamed(ok, job.it);
        if (other) {
          const cited = citedName(ok, other);
          logCheck(cited ? 'otherOutletCited' : 'otherOutletBare', job.it, { named: other, cited, head: ok.slice(0, 120) });
        }
        if (!topicMatch(ok, job.it)) logCheck('offTopic', job.it, { head: ok.slice(0, 120) });
        const so = searchOpening(ok);
        if (so) logCheck('searchOpening', job.it, { head: so });
      }
      // ٢٤ ديسمبر: بوابة التاريخ النسبي. الموديل بيخرج «النهاردة» رغم القاعدة في البرومبت،
      // فبنعيد التوليد مرة واحدة بشرط صريح، وبعدها بنمنع النشر ونسجّل العنصر بالـid.
      if (!ok && vr.why === 'relative-date') {
        const relTries = (relMiss.get(job.id) || 0) + 1;
        relMiss.set(job.id, relTries);
        if (relTries < 2) {
          job.it.__relStrict = true;
          queue.unshift(job);
          queued.add(job.id);
          console.warn('[summary] تاريخ نسبي ' + job.id + ' — إعادة توليد مرة واحدة');
          continue;
        }
        rejected.add(job.id);
        stats.failed++;
        metrics.bump('engineFail', 'rejected');
        metrics.bump('relativeDateBlocked');
        logCheck('relativeDateBlocked', job.it, { id: job.id, head: String(text || '').slice(0, 120) });
        console.warn('[summary] اتقفل ' + job.id + ': تاريخ نسبي بعد محاولتين');
        continue;
      }
      if (!ok) {
        stats.failed++;
        metrics.bump('engineFail', 'rejected');
        metrics.bump('rejectKind', rejectKind || 'unknown');
        const techTries = techMiss.get(job.id) || 0;
        if (rejectKind === 'technical' && techTries < 1) {
          // رد فاضي/مقطوع/غريب: ده عيب في اللحظة مش في الصف. محاولة تانية في دورة جاية،
          // وبعد كده بنسقطه. أقصى محاولتين لأي صف.
          techMiss.set(job.id, techTries + 1);
          console.warn('[summary] مرفوض فنياً ' + job.id + ' (' + (vr.why || '?') + ') — محاولة تانية بعدين');
        } else {
          rejected.add(job.id);
          console.warn('[summary] مرفوض ' + job.id + ' (' + rejectKind + (vr.why ? ':' + vr.why : '') + ')');
        }
        continue;
      }
      // بوابة الرقة: مش بننشر صفحة كنا هنخفيها بكرة
      const thin = thinReason(ok, job.it);
      if (thin) {
        const n = (thinMiss.get(job.id) || 0) + 1;
        thinMiss.set(job.id, n);
        if (n >= 3) rejected.add(job.id);
        stats.thin = (stats.thin || 0) + 1;
        logCheck('thin', job.it, { why: thin, tries: n, head: ok.slice(0, 120) });
        console.warn('[thin] ' + job.id + ': ' + thin + ' (محاولة ' + n + ')');
        continue;
      }
      lastProvider = usedProvider || (usedAlt ? 'alt' : '');
      record(Object.assign({ id: job.id }, job.it), ok, job.section, usedAlt);
      stats.byEngine = stats.byEngine || {};
      stats.byEngine[usedProvider] = (stats.byEngine[usedProvider] || 0) + 1;
      if (usedAlt) {
        stats.alt = (stats.alt || 0) + 1;
        if (altLogged < 3) { altLogged++; console.log('[alt] ' + job.id + ' | ' + ok.slice(0, 320)); }
      }
      stats.done++;
      written++;
      // أي عنصر بيعدّي معناه إن فيه محرك شغال: نرجع السقف لحاله
      limitStrikes = 0;
      checksDirty = true; // كمان عشان ميزانية Groq تتحفظ مع العدادات
      stats.queued = queue.length;
    }
  } finally {
    if (gen === pumpGen) {
      busy = false;
      clearTimeout(inFlightTimer);
      inFlight = null;
    }
    stats.queued = queue.length;
    // ٢٤ ديسمبر: الدورة اللي بتخلص من غير حد معدل بترجّع السقف لحاله
    if (!pausedByLimit) { limitStrikes = 0; stats.resumeAt = 0; }
    // سبب الوقف يبان بس لو فعلاً مفيش شغل اتكتب والطابور مستني
    stats.paused = queue.length && written === 0
      ? (enginesDown() ? 'all' : pausedByLimit ? 'limits' : geminiDown() ? 'gemini' : groqDown() ? 'groq' : pollinationsDown() ? 'alt' : '')
      : '';
  }
}

/* ---------- ربط الملخصات بالدورة الحالية ---------- */
function decorate(data) {
  const touch = (arr, section) => {
    (arr || []).forEach((it) => {
      if (!it || !it.url) return;
      it.id = itemId(it.url);
      it.section = section;
      const rec = map.get(it.id);
      if (rec && rec.s) it.source = rec.s; // المصدر المثبّت من أول مرة
      if (rec && rec.u) it.sourceUrl = rec.u; // ولينك المصدر المثبّت معاه
      const ov = EDITORIAL[it.id];
      if (ov && String(ov).trim()) {
        const held = editorialHoldReason(it, ov, rec);
        if (held) {
          // التعديل مبقاش يخص الصفحة دي: بيتوقف ويتسجل بدل ما يتنشر غلط
          logCheck('staleEdit', it, held);
          checksDirty = true;
        } else {
          record({ id: it.id, title: it.title, url: it.url, source: it.source, image: it.image || '', publishedAt: it.publishedAt }, ov, section);
          it.art = String(ov).trim();
          return;
        }
      }
      if (rec && rec.x && (rec.v || 0) >= PROMPT_VERSION && (!rec.alt || ALT_PUBLISH)) { it.art = tidyTail(rec.x); return; }
      if (it.skipSummary) {
        // السطر الثابت كان بيعدي من غير أي بوابة: هو نص جاهز مش نص محرك،
        // فقواعد الوقف (مصدر إكس، عنوان هاشتاج، أسماء موقوفة) مكانتش بتتطبق عليه.
        // ده كان الخرم اللي خلّى صفحة زي 0dk2x1l تتنشر.
        const heldT = isXItem(it) ? 'x-source-template' : holdReason(it);
        if (heldT) { logCheck('thin', it, { why: heldT }); checksDirty = true; return; }
        // مفيش مادة حقيقية عن الترند: بنكتب سطر ثابت أمين بدل ملخص مخترع
        record({ id: it.id, title: it.title, url: it.url, source: it.source, image: it.image || '', publishedAt: it.publishedAt },
          it.template || fallback(it), section);
        const made = map.get(it.id);
        if (made && made.x) it.art = made.x;
        return;
      }
      enqueue(it, section);
    });
  };
  touch(data.news, 'news');
  touch(data.games && data.games.news, 'games');
  touch(data.worldNews, 'worldnews');
  touch(data.social, 'social');
  touch(data.facebook, 'facebook');
  pump().catch(() => {});

  // قاعدة أحمد: مفيش خبر يتنشر من غير تفسيره المكتوب.
  // اللي تفسيره لسه بيتكتب مبيظهرش في الرئيسية ومش بياخد صفحة، وبنكمّل المكان
  // بأحدث أخبار من الأرشيف عندها تفسير كامل (آخر ٢٤ ساعة بس عشان ميبقاش قديم).
  // قاعدة أحمد: مفيش خبر ينشر غير لما يكون عنده تفسير + صورة حقيقية عدّت الفحص
  // ٣١ ديسمبر ٣:٣٣ص: رجعنا البوابة زي ما كانت — الصورة الحقيقية شرط للنشر.
  // بدل حبس الأخبار، بقى مسموح بـ١٠ صور للدورة (engine.js) عشان اللعندهم تفسير يلحقوا صورة.
  const publishable = (arr, section, min) => {
    const list = (arr || []).filter((it) => it && it.art && String(it.art).trim() && it.imgOk === true);
    const have = new Set(list.map((it) => it.id));
    if (list.length >= min) return list;
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const pad = recent(120).filter((r) => r && r.id && r.x && String(r.x).trim() &&
      (!r.alt || ALT_PUBLISH) && r.sec === section && !have.has(r.id) && (r.at || 0) >= dayAgo &&
      imgcheck.cachedOk(r.i));
    pad.slice(0, min - list.length).forEach((r) => {
      have.add(r.id);
      list.push({
        id: r.id, title: r.t, url: r.u, source: r.s, image: r.i || '',
        publishedAt: r.p || r.at, section, art: r.x, fromArchive: true,
      });
    });
    return list;
  };
  // خبر مثبّت بالإيد (زي حالة وفاة مؤكدة): بيتحط أول القسم، وبيقع لوحده بعد ٤٨ ساعة
  const pinCut = Date.now() - 48 * 60 * 60 * 1000;
  recentIds(400).filter((r) => r && r.pin && r.x && String(r.x).trim() && (r.at || 0) >= pinCut).forEach((r) => {
    const sec = r.sec || 'news';
    const list = sec === 'worldnews' ? data.worldNews : sec === 'games' ? (data.games && data.games.news) : data.news;
    if (!Array.isArray(list)) return;
    if (list.some((it) => it && it.id === r.id)) return;
    // الصورة اتشافت بالإيد قبل التثبيت، فبنعدّيها من فلتر الصور عشان الخبر ما يختفيش
    list.unshift({ id: r.id, title: r.t, url: r.u, source: r.s, image: r.i || '', publishedAt: r.p || r.at, section: sec, art: r.x, imgOk: true, pinned: true });
  });
  data.news = publishable(data.news, 'news', 16);
  data.worldNews = publishable(data.worldNews, 'worldnews', 6);
  if (data.games) data.games.news = publishable(data.games.news, 'games', 6);
  if (Array.isArray(data.gameNews)) data.gameNews = publishable(data.gameNews, 'games', 6);
  data.facebook = publishable(data.facebook, 'facebook', 0);
  data.social = publishable(data.social, 'social', 0);
  return data;
}

/* ---------- تفسير الترند: ليه الكلمة داخلة الترند، وإيه اللي وراها ---------- */
// بنكتب لكل ترند سطرين أو تلاتة بالعربي من مادة الأخبار المرتبطة بيه (مش نسخ عنوان)،
// وكل تفسير بيتحفظ في الأرشيف وبيبقى ليه صفحة على الموقع فيها المصدر.
const TREND_PER_COUNTRY = Math.max(1, Number(process.env.TREND_SUMMARY_PER_COUNTRY || 3));

// ترند زي حرف واحد أو رمز ملهوش معنى، ومش بنكتب عنه حاجة
function junkTrend(title) {
  const t = String(title || '').replace(/[#@]/g, '').trim();
  if (t.length < 3) return true;
  return (t.match(/[\u0621-\u064A\u0660-\u0669A-Za-z0-9]/g) || []).length < 3;
}

// التفسير لازم يكون مبني على العناوين المرتبطة نفسها: اسم مصدر منها أو كلمة من عنوانها.
// لو الموديل كتب كلام من دمّه، النص بيترفض وبنسيب السطر الأمين بداله.
function normName(x) { return String(x || '').toLowerCase().replace(/[’'`]/g, '').trim(); }

function groundedTrend(text, it) {
  const t = String(text || '');
  const tl = normName(t);
  const news = ((it && it.news) || []).filter((n) => n && n.title);
  if (!news.length) return false;
  // 1) اسم المصدر مكتوب في النص — عربي أو لاتيني (حسب Marca / زي ما كتبت BBC)
  const srcHit = news.some((n) => {
    const s = String(n.source || '').trim();
    if (!s) return false;
    const short = s.replace(/^www\./, '').split(/[.\/]/)[0];
    return [s, short, short.replace(/\s+/g, '')].some((c) => c && c.length >= 3 && tl.includes(normName(c)));
  });
  if (srcHit) return true;
  // 2) كلمة مشتركة بين عنوان الخبر والنص (شغل عربي زي الأول)
  const words = new Set();
  news.forEach((n) => String(n.title).split(/[\s،.,:;؟!()"'«»\-]+/).forEach((w) => { if (w.length >= 4) words.add(w); }));
  let hit = 0;
  words.forEach((w) => { if (t.includes(w)) hit++; });
  if (hit >= 1) return true;
  // 3) عناوين أجنبية بالكامل: مفيش كلمات عربية تشترك، فبنقبل اسم علم لاتيني
  //    من المصدر أو من العنوان نفسه (GTA 6، BioShock، Elche...) كدليل ربط
  const allForeign = news.every((n) => !/[\u0600-\u06FF]/.test(String(n.title)));
  if (allForeign) {
    const inText = (String(t).match(/[A-Za-z][A-Za-z0-9&.'-]{2,}/g) || []).map(normName);
    const pool = new Set();
    news.forEach((n) => {
      String(n.source || '').split(/[\s.\/]+/).forEach((w) => { if (w.length >= 3) pool.add(normName(w)); });
      String(n.title).split(/[\s،.,:;؟!()"'«»\-]+/).forEach((w) => { if (w.length >= 4) pool.add(normName(w)); });
    });
    return inText.some((w) => pool.has(w));
  }
  return false;
}

/* ---------- نسبة المصدر: نسبة مش مصادفة (٢٢ ديسمبر) ----------
 * "الفجر والشروق والظهر" دي مواعيد صلاة، والشروق جواها شروق الشمس مش جريدة الشروق.
 * نفس الحكاية في "الأهرامات" جوه الأهرام، و"البيان الرسمي" جوه البيان.
 * البوابة القديمة كانت بتدور على الاسم كجزء من أي كلمة، فكانت بتحجب صفحات سليمة.
 * القاعدة دلوقت: (١) الاسم كلمة كاملة بحدود كلمة، (٢) حواليه صيغة نسبة حقيقية
 * — حسب/بحسب/وفق/في تقرير/نقلا عن... قبل الاسم، أو فعل نشر/ذكر/أفاد بعده،
 * أو اسم وسيلة إعلام جنبه (جريدة/موقع/بوابة/وكالة)، أو الاسم بين علامات تنصيص.
 */
const WORD_CH = '[\\p{L}\\p{M}\\p{N}]';
const ATTRIB_BEFORE = [
  'حسب', 'بحسب', 'حسبما', 'وفق', 'وفقا', 'وفقًا', 'طبقا', 'طبقًا',
  'نقلا عن', 'نقلًا عن', 'كما نشر', 'كما ذكر', 'كما قالت', 'كما أكد', 'كما أفاد',
  'في تقرير', 'في تصريح', 'في بيان', 'according to', 'reported by', 'via',
  'نشر', 'نشرت', 'ذكر', 'ذكرت', 'أفاد', 'أفادت', 'نقل', 'نقلت', 'قال', 'قالت',
  'أعلن', 'أعلنت', 'كشف', 'كشفت', 'أوضح', 'أوضحت', 'أورد', 'أوردت', 'أشار', 'أشارت',
  // صيغ مصرية للفعل مع ضمير ملزوق: "وده اللي وضحته اليوم السابع"
  'وضح', 'وضحت', 'وضحه', 'وضحته', 'وضحتها', 'أكده', 'أكدته', 'ذكره', 'ذكرته', 'نشرته', 'نقلته',
];
// أفعال النسبة اللي بتيجي بعد الاسم: "الشروق نشرت" / "واليوم السابع وصفتها"
// (الضمير الملزوق في الآخر زي "ها" مش بيمنع المطابقة)
const REPORT_VERBS = 'نشر|نشرت|نشروا|ذكر|ذكرت|ذكروا|أفاد|أفادت|أفادوا|نقل|نقلت|نقلوا|قال|قالت|قالوا|أعلن|أعلنت|أعلنوا|كشف|كشفت|كشفوا|أوضح|أوضحت|أورد|أوردت|أشار|أشارت|رصد|رصدت|أضاف|أضافت|كتب|كتبت|كتبوا|وصف|وصفت|وصفوا|أكد|أكدت|أكدوا|حذر|حذرت|طالب|طالبت|شدد|شددت|لفت|لفتت|نوه|نوهت|تحدث|تحدثت|اعترف|اعترفت|نفى|نفت|ألمح|ألمحت|عرض|عرضت|بث|بثت|سلط|سلطت|تناول|تناولت|أبرز|أبرزت|غرّد|غرد|غرّدت|وضح|وضحت|وضحوا|أكده|أكدته|ذكرته|نشرته|نقلته|كشفته|أعلنته';
const ATTRIB_VERB_AFTER = new RegExp('^\\s*(?:' + REPORT_VERBS + '|reports?|reported|says|said|writes|wrote|published)(?:ه|ها|هم|هما|هن|ك|كم|نا|وا|ت|ة)?(?![\\p{L}\\p{M}])', 'u');
const ATTRIB_VERB_ANY = new RegExp('(?<![\\p{L}\\p{M}])(?:' + REPORT_VERBS + '|reported|says|said|published)(?:ه|ها|هم|هما|هن|ك|كم|نا|وا|ت|ة)?(?![\\p{L}\\p{M}])', 'u');
const MEDIA_NOUN_BEFORE = /(?:جريدة|صحيفة|موقع|بوابة|وكالة|قناة|شبكة|منصة|إذاعة|مجلة)\s+(?:ال)?$/u;
const QUOTE_CH = /[«»"'”“‘’]/;

// حروف الجر والعطف بتلزق في الكلمة العربية: "والمصري اليوم" / "فالشروق".
// فبنسمح بحرف واحد قبل الاسم، والحد الحقيقي بيبقى صيغة النسبة اللي حواليه.
function nameRegex(name) {
  const esc = String(name || '').trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  if (!esc) return null;
  return new RegExp('(?<!' + WORD_CH + ')[وفبكل]?(' + esc + ')(?!' + WORD_CH + ')', 'giu');
}

// الاسم ده متذكر في النص كنسبة لمصدر، مش كلمة عابرة
function attributedName(text, name) {
  const t = String(text || '');
  const re = nameRegex(name);
  if (!re) return false;
  let m;
  while ((m = re.exec(t)) !== null) {
    const end = m.index + m[0].length;
    const start = end - (m[1] ? m[1].length : m[0].length);
    const before = t.slice(Math.max(0, start - 48), start);
    const after = t.slice(end, end + 40);
    const beforeTrim = before.replace(/\s+$/, '');
    const afterTrim = after.replace(/^\s+/, '');
    if (QUOTE_CH.test(beforeTrim.slice(-1)) && QUOTE_CH.test(afterTrim.slice(0, 1))) return true;
    if (MEDIA_NOUN_BEFORE.test(before)) return true;
    if (ATTRIB_VERB_AFTER.test(after)) return true;
    // الفعل ممكن ييجي بعد اسم تاني في نفس الجملة: "واليوم السابع وMasrawy نقلوا".
    // لكن لو اللي بينهم كلمة عربية طويلة يبقى الاسم جزء من تركيب مش نسبة
    // ("متلازمة الشرق الأوسط التنفسية" / "الشرق الأوسط وإفريقيا أكدت").
    const verbAhead = ATTRIB_VERB_ANY.exec(after.slice(0, 16));
    if (verbAhead && !/[\u0600-\u06FF]{3,}/.test(after.slice(0, verbAhead.index))) return true;
    for (const ph of ATTRIB_BEFORE) {
      const pr = new RegExp(ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]{0,20}$', 'iu');
      if (pr.test(before)) return true;
    }
  }
  return false;
}

// ذكر اسم مصدر في النص (لاتيني بكلمة كاملة، عربي بالاحتواء)
function mentionsName(tl, n) {
  if (!n) return false;
  if (/^[a-z0-9 .&'\u2019-]+$/.test(n)) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-z0-9])' + esc + '([^a-z0-9]|$)', 'i').test(tl);
  }
  return tl.includes(n);
}

// أي مصدر تاني من مصادر نفس الصف اتذكر في النص = نسبة الخبر لمصدر غير المقال المرجعي
function otherSourceMentioned(text, it, anchorSource) {
  const anchor = normName(anchorSource);
  const list = [...new Set(((it && it.news) || []).filter((n) => n && n.source).map((n) => String(n.source).trim()))];
  for (const name of list) {
    const n = normName(name);
    if (!n || n.length < 4) continue;
    if (n === anchor || n.includes(anchor) || anchor.includes(n)) continue;
    if (attributedName(text, n)) return name;
  }
  return '';
}

// التفسير الجديد لازم يكون مبني على نفس المقال اللي اسمه ولينكه على الصفحة (مش على أي خبر من التلاتة)
function groundedTrendStrict(text, it) {
  const a = anchorOf(it);
  if (!a) return false;
  const t = String(text || '');
  const tl = normName(t);
  const src = String((it && it.source) || a.source || '').trim();
  // قاعدة أحمد: ممنوع نسبة الخبر لمصدر تاني، حتى لو النص فيه كلمة من عنوان المقال المرجعي
  if (otherSourceMentioned(t, it, src)) return false;
  if (src) {
    const short = src.replace(/^www\./, '').split(/[.\/]/)[0];
    if ([src, short, short.replace(/\s+/g, '')].some((c) => c && c.length >= 3 && tl.includes(normName(c)))) return true;
  }
  const words = String(a.title || '').split(/[\s،.,:;؟!()"'«»\-]+/).filter((w) => w.length >= 4);
  if (words.some((w) => t.includes(w))) return true;
  if (!/[\u0600-\u06FF]/.test(String(a.title))) {
    const inText = (t.match(/[A-Za-z][A-Za-z0-9&.'-]{2,}/g) || []).map(normName);
    const pool = new Set();
    String(src).split(/[\s.\/]+/).forEach((w) => { if (w.length >= 3) pool.add(normName(w)); });
    String(a.title).split(/[\s،.,:;؟!()"'«»\-]+/).forEach((w) => { if (w.length >= 4) pool.add(normName(w)); });
    return inText.some((w) => pool.has(w));
  }
  return false;
}

function decorateTrends(data) {
  const seen = new Set();
  const walk = (arr, country, limit) => {
    (arr || []).slice(0, limit).forEach((it) => {
      if (!it || !it.title) return;
      const key = String(country || '') + '|' + String(it.title).trim();
      if (seen.has(key)) return;
      seen.add(key);
      it.countryName = it.countryName || country;
      it.section = 'trend';
      // كلمة الترند لازم تكون كلمة فعلية: حرف واحد أو رمز مش ترند يستاهل صفحة،
      // فبنسيبه بلينكه الخارجي من غير صفحة عندنا
      if (junkTrend(it.title)) { delete it.id; return; }
      it.id = itemId('trend:' + String(country || '') + ':' + String(it.title).trim());
      const news = (it.news || []).filter((n) => n && n.title);
      if (!it.source) it.source = (it.anchor && it.anchor.source) || (news[0] && news[0].source) || 'خبر';
      const rec = map.get(it.id);
      if (rec && rec.s) it.source = rec.s; // المصدر المثبّت من أول مرة
      if (rec && rec.u) it.sourceUrl = rec.u; // ولينك المصدر المثبّت معاه
      // اللابل واللينك لازم يكونوا من نفس المقال: لو المصدر متثبت واللينك الحالي
      // رايح لموقع تاني، بنمشي بلينك المصدر المتثبت بدل ما نعرض اسم موقع على لينك غيره
      if (rec && rec.s && rec.u && /^https?:\/\//.test(rec.u) && !/google\.com/i.test(rec.u) && rec.u !== it.url) {
        it.url = rec.u;
        if (it.anchor && it.anchor.url && it.anchor.url !== rec.u) it.anchor = { title: it.anchor.title, url: rec.u, source: rec.s };
      }
      const ov = EDITORIAL[it.id];
      if (ov && String(ov).trim()) {
        record({ id: it.id, title: it.title, url: it.url, source: it.source, image: it.image || '', publishedAt: it.publishedAt }, ov, 'trend');
        it.art = String(ov).trim();
        return;
      }
      // صف جديد: اللينك اللي الصفحة هتشاور عليه هو نفس لينك المقال المرجعي اللي الاسم منه
      if (!it.sourceUrl && it.anchor && it.anchor.url) it.sourceUrl = it.anchor.url;
      if (rec && rec.x && (rec.v || 0) >= PROMPT_VERSION && groundedTrend(rec.x, it) && (!rec.alt || ALT_PUBLISH)) {
        it.art = tidyTail(rec.x);
        it.ready = true;
        // الصفحة المنشورة بتفضل على مقالها المثبّت: نفس اللي الاسم والزرار بيشاوروا عليه
        if (rec.u) it.url = rec.u;
        return;
      }
      it.ready = false;
      // مفيش مادة حقيقية عن الترند: بنسيب السطر الأمين بدل تفسير مخترع
      if (!news.length) return;
      enqueue(it, 'trend', 'trend');
    });
  };
  walk(data.egypt, 'مصر', 10);
  (data.arab || []).forEach((c) => walk(c.trends, c.name, TREND_PER_COUNTRY));
  (data.world || []).forEach((c) => walk(c.trends, c.name, TREND_PER_COUNTRY));
  pump().catch(() => {});
  return data;
}

// ٢٨ ديسمبر: للناشر المستقل (publish-once.js) — بيطبّق نصوص المحرر على ملفات الأيام
// ويحفظها بنفس منطق المحرك بالظبط (نفس applyEditorial ونفس flush). مفيش منطق جديد.
async function applyEditorialNow() {
  await loadArchive();
  const n = await applyEditorial();
  if (n) await flush();
  return n;
}

module.exports = {
  __groundedTrend: groundedTrend,
  __groundedTrendStrict: groundedTrendStrict,
  __anchorOf: anchorOf,
  __trendMsg: trendMsg,
  __bodyUsable: bodyUsable,
  archiveReady: () => archiveReady,
  lastProvider: () => lastProvider,
  gaps: () => ({ gemini: GAP_MS, groq: GROQ_GAP_MS, alt: ALT_GAP_MS }),
  __validWith: validWith,
  __isRealArticleUrl: isRealArticleUrl,
  __isSearchPageUrl: isSearchPageUrl,
  __thinReason: thinReason,
  applyEditorial,
  applyEditorialNow,
  editorialSkips: () => editorialSkips.slice(-40).map((x) => ({ id: x.id, why: x.why, named: x.named, at: x.at })),
  editorialApplied: () => editorialApplied.slice(-20),
  __isXItem: isXItem,
  __topicMatch: topicMatch,
  __otherOutletNamed: otherOutletNamed,
  __citedName: citedName,
  checks: () => ({
    badLink: checks.badLink,
    otherOutletCited: checks.otherOutletCited,
    otherOutletBare: checks.otherOutletBare,
    offTopic: checks.offTopic,
    gateThin: checks.thin,
    heldBadLink: badLinkHold.size,
    staleEdit: checks.staleEdit || 0,
    searchOpening: checks.searchOpening || 0,
    searchOpeningSamples: searchSamples.slice(-5),
    samples: checkSamples.length,
    badLinkSamples: badLinkSamples.slice(-5),
    thinSamples: thinSamples.slice(-5),
    staleEditSamples: staleSamples.slice(-200),
  }),
  __materialOk: materialOk,
  __otherSourceMentioned: otherSourceMentioned,
  pinnedSource: (id) => { const r = map.get(id); return (r && r.s) || ''; },
  pinnedSourceUrl: (id) => { const r = map.get(id); return (r && r.u) || ''; },
  perCycle: () => cycleCap(),
  groqBudget,
  __editorialHoldReason: editorialHoldReason, PROMPT_VERSION, itemId, decorate, staleEdits: () => staleSamples.slice(0, 200), decorateTrends, get, recent, recentIds, visible, record, fallback, absDateAr, valid, loadArchive, stats, runEngine: engine,
  engineName: () => (usingGemini() ? 'gemini' : 'pollinations'),
};
