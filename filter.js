'use strict';
// فلتر المحتوى الجنسي — بيشتغل على كل عنوان في كل قسم، وكل مرة الصفحة بتتعرض.

// كلمات/جذور واضحة: بتتقارن كجزء من النص بعد التطبيع (مفيش لبس فيها)
const HARD = [
  'سكس', 'سكسي', 'اباحي', 'اباحيه', 'بورن', 'عاهر', 'دعاره', 'شرموط', 'قحبه',
  'ميا خليفه', 'شهواني', 'شهوانيه', 'porn', 'pornhub', 'xnxx', 'brazzers', 'xxx',
  'nsfw', 'nude', 'nudity', 'onlyfans', 'hentai', 'erotic', 'milf', 'orgasm',
  'masturb', 'sextape', 'sex tape', 'escort', 'prostitut', 'camgirl', 'rule34',
];

// كلمات لازم تتطابق كلمة كاملة (عشان "جنسية" = nationality ميتحجبهاش)
const WORDS = [
  'جنس', 'الجنس', 'جنسي', 'الجنسي', 'جنسيا', 'تعري', 'تعريه', 'عاري', 'عاريه',
  'sex', 'sexual', 'sexy', 'sexuality', 'naked',
];

function normalize(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const hardRe = HARD.map((w) => new RegExp(escapeRe(normalize(w)).replace(/\s+/g, '\\s+'), 'u'));
const wordRe = WORDS.map((w) => new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(normalize(w)) + '(?![\\p{L}\\p{N}])', 'u'));

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function isExplicit(text, extraWords) {
  const n = normalize(text);
  if (!n) return false;
  for (const re of hardRe) if (re.test(n)) return true;
  for (const re of wordRe) if (re.test(n)) return true;
  for (const w of extraWords || []) {
    const nw = normalize(w);
    if (nw && n.includes(nw)) return true;
  }
  return false;
}

module.exports = { isExplicit, normalize };
