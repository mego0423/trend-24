'use strict';
// الصفحات الثابتة (عن الموقع، الخصوصية، الشروط، الاتصال) من غير سيرفر
process.env.DATA_DIR = process.env.DATA_DIR || '/tmp/data';
const { renderAbout, renderPrivacy, renderCookies, renderTerms, renderContact } = require('../render');
const { siteConfig, send } = require('./_shared');
const PAGES = { '/about': renderAbout, '/privacy': renderPrivacy, '/cookies': renderCookies, '/terms': renderTerms, '/contact': renderContact };

module.exports = async function handler(req, res) {
  let p = '';
  try { p = new URL(req.url, 'http://localhost').searchParams.get('p') || ''; } catch (e) {}
  const fn = PAGES[p];
  if (!fn) return send(res, 404, '<h1>404</h1>', 'text/html; charset=utf-8', 'no-store');
  const cfg = await siteConfig();
  return send(res, 200, fn(cfg), 'text/html; charset=utf-8', 'public, s-maxage=300, stale-while-revalidate=3600');
};
