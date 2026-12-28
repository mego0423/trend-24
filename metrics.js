'use strict';
// عدّادات اليوم: بتتجمع في الذاكرة وبتتحفظ في الريبو كل دقيقة عشان تفضل بعد أي restart
const store = require('./store');

function dayKey(d) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date());
  } catch {
    return new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  }
}

function blank(day) {
  return { day, imgOk: 0, imgBad: 0, imgNoFind: 0, gnewsMapHit: 0, gnewsUnwrapFail: 0, gnewsBatchOk: 0, engineFail: {}, reasons: {}, pauses: 0, restarts: 0 };
}

let cur = blank(dayKey());
let dirty = false;
let saving = null;
let ready = false;
// ٢٨ ديسمبر: الحفظ كل دقيقة كان بيولّد PUT كل ما عدّاد يتغير، وكل فشل بيحجز
// اتصال ٣٠ ثانية مع api.github.com (نفس العطل اللي أوقف النشر). بقى كل ٥ دقايق،
// وبعد كل فشل بنبعد (٢ / ٥ / ١٥ دقيقة) بدل ما نعيد كل دقيقة.
const SAVE_EVERY_MS = 5 * 60 * 1000;
const BACKOFF_MIN = [2, 5, 15];
let failStreak = 0;
let timer = null;
function scheduleNext() {
  const ms = failStreak ? BACKOFF_MIN[Math.min(failStreak - 1, BACKOFF_MIN.length - 1)] * 60000 : SAVE_EVERY_MS;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { save(false); }, ms);
  if (timer.unref) timer.unref();
}

function roll() {
  const k = dayKey();
  if (k === cur.day) return;
  const old = cur;
  save(true);
  cur = blank(k);
  console.log('[metrics] يوم جديد ' + k + ' (اليوم اللي فات: ' + old.day + ')');
}

function bump(key, sub) {
  roll();
  if (key === 'reason') {
    const k = String(sub || 'unknown');
    cur.reasons[k] = (cur.reasons[k] || 0) + 1;
  } else if (key === 'engineFail') {
    const k = String(sub || 'unknown');
    cur.engineFail[k] = (cur.engineFail[k] || 0) + 1;
  } else {
    cur[key] = (cur[key] || 0) + 1;
  }
  dirty = true;
}

async function save(force) {
  if (!dirty && !force) { scheduleNext(); return; }
  if (!store.durable || !store.durable().configured) { dirty = false; scheduleNext(); return; }
  if (saving) return saving;
  dirty = false;
  const body = JSON.stringify(cur, null, 1);
  const day = cur.day;
  saving = store.ghPutFile('metrics/' + day + '.json', body, 'metrics ' + day)
    .then(() => { failStreak = 0; })
    .catch((e) => { dirty = true; failStreak++; console.warn('[metrics] حفظ فشل (' + failStreak + '): ' + e.message); })
    .finally(() => { saving = null; scheduleNext(); });
  return saving;
}

async function init() {
  if (ready) return;
  ready = true;
  cur.restarts = (cur.restarts || 0) + 1;
  dirty = true;
  try {
    if (store.durable && store.durable().configured) {
      const f = await store.ghGetFile('metrics/' + cur.day + '.json');
      if (f && f.text) {
        const prev = JSON.parse(f.text);
        if (prev && prev.day === cur.day) {
          cur.imgOk = prev.imgOk || 0;
          cur.imgBad = prev.imgBad || 0;
          cur.imgNoFind = prev.imgNoFind || 0;
          // ٢٨ ديسمبر: عدّادات فك جوجل نيوز كانت بتتصفّر مع كل قيام — بقت محفوظة
          cur.gnewsMapHit = prev.gnewsMapHit || 0;
          cur.gnewsUnwrapFail = prev.gnewsUnwrapFail || 0;
          cur.gnewsBatchOk = prev.gnewsBatchOk || 0;
          cur.pauses = prev.pauses || 0;
          cur.reasons = prev.reasons || {};
          cur.engineFail = prev.engineFail || {};
          cur.restarts = (prev.restarts || 0) + 1;
          console.log('[metrics] كمّلت عدّادات اليوم من آخر نسخة');
        }
      }
    }
  } catch (e) {
    console.warn('[metrics] قراءة عدّادات اليوم: ' + e.message);
  }
  scheduleNext();
  save(false);
}

function snapshot() {
  return JSON.parse(JSON.stringify(cur));
}

module.exports = { bump, save, init, snapshot, dayKey };
