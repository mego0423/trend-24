'use strict';
// الصفحة الرئيسية من الفيد المنشور — من غير سيرفر ورا
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { renderPage } = require('../render');
const { getJson, siteConfig, send, filterCards } = require('./_shared');

module.exports = async function handler(req, res) {
  const data = await getJson('feed.json', 30000, true);
  if (!data) return send(res, 503, '<!doctype html><meta charset="utf-8"><title>Trend 24</title><p>جارٍ التحديث…</p>', 'text/html; charset=utf-8', 'no-store');
  const cfg = await siteConfig();
  try {
    // كارت لصفحة مخفية (أو صفحة بترجع ٤٠٤) بيفتح ٤٠٤، فبنشيله من العرض.
    return send(res, 200, renderPage(await filterCards(data, cfg), cfg), 'text/html; charset=utf-8', 'public, s-maxage=60, stale-while-revalidate=600');
  } catch (e) {
    return send(res, 500, 'error', 'text/plain; charset=utf-8', 'no-store');
  }
};
