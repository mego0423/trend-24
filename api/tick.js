'use strict';
// نقطة الدورة للمحرك: بتنفّذ دورة واحدة (جمع -> بوابة الصور -> التزيين -> حفظ الأرشيف)
// محمية بمفتاح في الهيدر أو في الكويري. مفيش مفتاح متسجّل = مفيش تشغيل.
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';

const engine = require('../engine');

function keyOf(req) {
  try {
    const u = new URL(req.url, 'http://localhost');
    return u.searchParams.get('key') || '';
  } catch (e) {
    return '';
  }
}

module.exports = async function handler(req, res) {
  const t0 = Date.now();
  const secret = String(process.env.TICK_SECRET || '');
  const sent = String(req.headers['x-tick-key'] || keyOf(req) || '');
  if (!secret) {
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: false, error: 'TICK_SECRET not configured' }));
  }
  if (sent !== secret) {
    res.statusCode = 401;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
  }
  const state = { data: null, at: 0, error: null, refreshing: false };
  const fillMs = Math.max(0, Number(process.env.TICK_FILL_MS || 0) || 0);
  await engine.runCycle(state, { awaitFillMs: fillMs });
  const d = state.data || {};
  const body = {
    ok: !state.error,
    error: state.error || null,
    ms: Date.now() - t0,
    updatedAt: state.at || null,
    counts: {
      egypt: (d.egypt || []).length,
      matches: (d.matches || []).length,
      arab: (d.arab || []).length,
      news: (d.news || []).length,
      world: (d.world || []).length,
      wiki: (d.wiki || []).length,
      games: (d.games && d.games.items ? d.games.items.length : 0),
    },
    sourcesFailed: (d.health || []).filter((h) => !h.ok).map((h) => h.name),
  };
  res.statusCode = body.ok ? 200 : 500;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  return res.end(JSON.stringify(body));
};
