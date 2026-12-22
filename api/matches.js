'use strict';
// مباريات اليوم من الفيد المنشور
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { getJson, send } = require('./_shared');

module.exports = async function handler(req, res) {
  const data = await getJson('feed.json', 30000, true);
  if (!data) return send(res, 503, JSON.stringify({ ok: false }), 'application/json; charset=utf-8', 'no-store');
  const body = { ok: true, updatedAt: data.updatedAt || null, fixtures: data.fixtures || [], matches: data.matches || [] };
  return send(res, 200, JSON.stringify(body), 'application/json; charset=utf-8', 'public, s-maxage=60, stale-while-revalidate=600');
};
