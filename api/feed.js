'use strict';
// الفيد من الأرشيف المنشور — نفس شكل /api/feed القديم
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { getJson, siteConfig, send, filterCards } = require('./_shared');

module.exports = async function handler(req, res) {
  const data = await getJson('feed.json', 30000, true);
  if (!data) return send(res, 503, JSON.stringify({ ok: false, error: 'feed unavailable' }), 'application/json; charset=utf-8', 'no-store');
  const cfg = await siteConfig();
  return send(res, 200, JSON.stringify(await filterCards(data, cfg)), 'application/json; charset=utf-8', 'public, s-maxage=60, stale-while-revalidate=600');
};
