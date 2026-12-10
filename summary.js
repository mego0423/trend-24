'use strict';
// ملخصات عربية لكل خبر + أرشيف الصفحات (عشان اللينكات اللي اتشيرت تفضل شغالة)
const { isExplicit } = require('./filter');
const store = require('./store');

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
const GAP_MS = Math.max(3000, Number(process.env.SUMMARY_GAP_MS || 0) || (usingGemini() ? 6000 : 46000));
const MAX_QUEUE = Math.max(1, Number(process.env.SUMMARY_MAX_QUEUE || 60));
const KEEP_DAYS = Math.max(1, Number(process.env.ARTICLE_KEEP_DAYS || 21));
// رقم نسخة البرومبت: لو اتغير، الملخصات القديمة بتتكتب تاني بالنسخة الجديدة
const PROMPT_VERSION = 2;

const SYS = [
  'انت محرر أخبار مصري في موقع ترند ٢٤، وبتكتب لجمهور مصري على السوشيال ميديا.',
  'اكتب ملخص للخبر من ٣ لـ ٤ جمل بالمصري العادي: زي ما حد بيحكي لصاحبه، مش فصحى جرنال ومش عامية زيادة.',
  'القواعد:',
  '١. أول جملة هي الخبطة: أقوى معلومة في الخبر نفسه (رقم، اسم، قرار، نتيجة) بصياغة قصيرة تشد. من غير سؤال ومن غير مبالغة.',
  '٢. بعدها الجمل اللي فيها الحقائق المهمة، كل جملة معلومة جديدة، بالترتيب.',
  '٣. استخدم التفاصيل اللي في النص. ممنوع تخترع أرقام أو أسماء أو نتايج مش موجودة.',
  '٤. ممنوع الحشو والتحفظ: ممنوع "التفاصيل المتاحة لا توضح" و"لم يتسن لنا التأكد" و"حسب النص" و"المقال بيقول". لو النص فيه معلومتين اكتب جملتين مضبوطين أحسن من أربعة فيهم كلام فاضي.',
  '٥. ممنوع تكتب كلمة العنوان أو الوصف، وممنوع سؤال بلاغي أو "هل تعلم"، وممنوع هاشتاج أو إيموجي.',
  '٦. متنسخش صياغة المصدر: اكتب بأسلوبك، ومتاخدش أكتر من ٣ كلمات ورا بعض حرفيًا.',
  '٧. الطول ٤٠ لـ ١٠٠ كلمة. اكتب الملخص بس من غير مقدمة ولا عنوان.',
  '٨. سيب مسافة بعد كل نقطة أو علامة استفهام، وتأكد إن كل كلمة مكتوبة كاملة.',
  'أمثلة على النبرة المطلوبة:',
  '- "أسعار البنزين اتغيرت، واللي جاي ممكن يغلي حاجات تانية. قرار تحريك أسعار المنتجات البترولية خلّى الناس تسأل عن الخبز والمواصلات، والتضخم رجع تاني على الطاولة."',
  '- "مليون و٧٠٠ ألف مسافر في مطار شانغي اتسربت بياناتهم. المطار طلع تحذير للمسافرين من مكالمات وإيميلات نصب، وطلب منهم ياخدوا بالهم."',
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
  parts.push('اكتب الملخص العربي دلوقت.');
  return parts.join('\n');
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------- المحركات ---------- */
async function callPollinations(it) {
  const body = {
    model: process.env.SUMMARY_MODEL || 'openai-fast',
    messages: [{ role: 'system', content: SYS }, { role: 'user', content: userMsg(it) }],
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
    throw Object.assign(new Error('pollinations: ' + (err.code || 'error')), { waitMs: m ? Number(m[1]) * 1000 : 45000 });
  }
  const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!c) throw new Error('pollinations: رد فاضي');
  return c;
}

async function callGemini(it) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('gemini: مفيش مفتاح');
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYS }] },
      contents: [{ role: 'user', parts: [{ text: userMsg(it) }] }],
      generationConfig: { temperature: 0.85, maxOutputTokens: 600 },
    }),
    signal: AbortSignal.timeout(40000),
  });
  const raw = await res.text();
  let j = null;
  try { j = JSON.parse(raw); } catch { throw new Error('gemini: رد مش JSON'); }
  if (!res.ok) throw new Error('gemini: HTTP ' + res.status);
  const c = j && j.candidates && j.candidates[0] && j.candidates[0].content &&
    j.candidates[0].content.parts && j.candidates[0].content.parts.map((p) => p.text || '').join(' ');
  if (!c) throw new Error('gemini: رد فاضي');
  return c;
}

function engine(it) {
  if (ENGINE === 'gemini' || (ENGINE === 'auto' && process.env.GEMINI_API_KEY)) return callGemini(it);
  return callPollinations(it);
}

/* ---------- تنضيف وفحص ---------- */
function valid(text) {
  let t = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:الملخص|ملخص)\s*[:：]\s*/u, '')
    .replace(/^["'«»\s]+|["'«»\s]+$/g, '')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return '';
  // مسافة بعد علامة نهاية الجملة لو الموديل سابها ملزوقة
  t = t.replace(/([.؟!…])(?=[^\s\d.؟!…])/g, '$1 ').replace(/\s+/g, ' ').trim();
  if (/العنوان|الوصف|المقال بيقول|حسب النص|النص الأصلي/.test(t)) return '';
  const ar = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const lat = (t.match(/[A-Za-z]/g) || []).length;
  if (ar < 40) return '';
  if (lat > ar * 0.4) return '';
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 18 || words > 170) return '';
  if (isExplicit(t)) return '';
  if (t.length > 900) t = t.replace(/[^.؟!]*$/, '').trim() || t.slice(0, 900);
  return t;
}

// لو الموديل فشل: ملخص من نص المصدر نفسه + سطر بسيط، عشان الصفحة متبقاش فاضية أبدًا
function fallback(it) {
  const ex = String(it.summary || '').replace(/\s+/g, ' ').trim();
  const src = it.source || 'المصدر';
  if (!ex) return 'الخبر ده لسه واصل من ' + src + '، والملخص الكامل بيتجهز. التفاصيل من المصدر تحت.';
  const end = /[.!؟…]$/.test(ex) ? '' : '.';
  return ex + end + ' التفاصيل الكاملة من ' + src + ' تحت.';
}

/* ---------- أرشيف الصفحات ---------- */
const map = new Map();       // id -> record
const dirty = new Map();     // day -> true
let archiveReady = false;
let saveTimer = null;

function dayKey(ts) { return new Date(ts || Date.now()).toISOString().slice(0, 10); }

async function loadArchive() {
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
    console.log('[articles] اتقرأ ' + map.size + ' صفحة من الأرشيف');
  } catch (e) {
    console.warn('[articles] قراءة الأرشيف فشلت: ' + e.message);
  }
  archiveReady = true;
}

function scheduleSave(day) {
  dirty.set(day, true);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 15000);
}

async function flush() {
  if (!store.durable || !store.durable().configured) { dirty.clear(); return; }
  for (const day of Array.from(dirty.keys())) {
    dirty.delete(day);
    const obj = {};
    for (const [id, rec] of map) if (rec.d === day) obj[id] = rec;
    try {
      await store.ghPutFile('articles/' + day + '.json', JSON.stringify(obj));
    } catch (e) {
      console.warn('[articles] حفظ ' + day + ' فشل: ' + e.message);
      dirty.set(day, true);
    }
  }
}

function record(it, text, section) {
  const id = it.id || itemId(it.url);
  const rec = {
    d: dayKey(),
    t: String(it.title || '').slice(0, 300),
    u: String(it.url || ''),
    s: String(it.source || ''),
    i: String(it.image || ''),
    p: it.publishedAt || 0,
    sec: section || it.section || 'news',
    x: String(text || ''),
    v: PROMPT_VERSION,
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

// هل الصفحة مسموح تظهر بالنسبالي؟ (نفس قواعد اللوحة: مخفي، كلمات محجوبة، مصدر محجوب)
function visible(rec, cfg) {
  if (!rec) return false;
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

/* ---------- الطابور ---------- */
const queue = [];
const queued = new Set();
let busy = false;
let lastAt = 0;
const stats = { done: 0, failed: 0, queued: 0 };

function enqueue(it, section) {
  const id = it.id || itemId(it.url);
  const have = map.get(id);
  if (have && have.x && (have.v || 0) >= PROMPT_VERSION) return;
  if (queued.has(id) || queue.length >= MAX_QUEUE) return;
  queued.add(id);
  queue.push({ id, section, it: { title: it.title, summary: it.summary, source: it.source, url: it.url, image: it.image, publishedAt: it.publishedAt, body: it.body } });
  stats.queued = queue.length;
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const gap = Math.max(0, GAP_MS - (Date.now() - lastAt));
      if (gap) await sleep(gap);
      const job = queue.shift();
      queued.delete(job.id);
      lastAt = Date.now();
      let text = '';
      let lastErr = null;
      if (!job.it.body) {
        try { job.it.body = await articleText(job.it.url); } catch {}
      }
      for (let attempt = 0; attempt < 3 && !text; attempt++) {
        try {
          text = await engine(job.it);
        } catch (e) {
          lastErr = e;
          if (e.waitMs) lastAt = Date.now() + Math.max(0, e.waitMs - GAP_MS);
          const transient = /HTTP (429|500|502|503|504)|timeout|fetch failed|network/i.test(String(e.message || ''));
          if (attempt < 2 && transient) { await sleep(4000 + attempt * 4000); continue; }
          break;
        }
      }
      if (!text) {
        stats.failed++;
        console.warn('[summary] ' + (lastErr && lastErr.message ? lastErr.message : 'فشل'));
        continue;
      }
      const ok = valid(text);
      if (!ok) { stats.failed++; console.warn('[summary] مرفوض ' + job.id); continue; }
      record(Object.assign({ id: job.id }, job.it), ok, job.section);
      stats.done++;
      stats.queued = queue.length;
    }
  } finally {
    busy = false;
    stats.queued = 0;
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
      if (rec && rec.x && (rec.v || 0) >= PROMPT_VERSION) { it.art = rec.x; return; }
      if (it.skipSummary) {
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
  return data;
}

module.exports = {
  PROMPT_VERSION, itemId, decorate, get, recent, visible, record, fallback, valid, loadArchive, stats, runEngine: engine,
  engineName: () => (usingGemini() ? 'gemini' : 'pollinations'),
};
