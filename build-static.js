'use strict';
// بيبني نسخة HTML ثابتة تتحط على أي استضافة (Netlify / GitHub Pages) —
// الصفحة نفسها بتجيب الترند الجديد من /api/* (Netlify proxy) كل ما حد يفتحها.
const fs = require('fs');
const path = require('path');
const { collect } = require('./collect');
const { renderPage } = require('./render');
const store = require('./store');

const ARAB = ['EG', 'SA', 'AE', 'KW', 'QA', 'MA', 'DZ', 'TN', 'JO', 'LB', 'IQ', 'US', 'GB'];
const NEWS = [
  'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9',
  'https://feeds.bbci.co.uk/arabic/rss.xml',
  'https://arabic.cnn.com/api/v1/rss/rss.xml',
  'https://news.google.com/rss?hl=ar&gl=EG&ceid=EG:ar',
  'https://www.youm7.com/rss/SectionRss?SectionID=65',
  'https://feeds.bbci.co.uk/news/world/rss.xml',
];
const GAMES = [
  'https://true-gaming.net/home/feed/',
  'https://vga4a.com/feed/',
  'https://arabhardware.net/feed/',
  'https://www.pcgamer.com/rss/',
  'https://www.eurogamer.net/feed',
];

function redirects() {
  const lines = ['# بروكسي للمصادر: بيخلي الصفحة الثابتة تجيب داتا جديدة من غير سيرفر'];
  ARAB.forEach((c) => lines.push('/api/gt/' + c + '  https://trends.google.com/trending/rss?geo=' + c + '  200'));
  NEWS.forEach((u, i) => lines.push('/api/news/' + (i + 1) + '  ' + u + '  200'));
  GAMES.forEach((u, i) => lines.push('/api/games/' + (i + 1) + '  ' + u + '  200'));
  lines.push('/api/steam  https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/  200');
  lines.push('/api/app/:id  https://store.steampowered.com/api/appdetails/:id  200');
  return lines.join('\n') + '\n';
}

async function fillFromFeed(data) {
  // وقت البناء على Vercel بوابة الأخبار ممكن تطلع صفر (التفسيرات لسه ما اتزامنتش)،
  // فالصفحة الثابتة كانت بتتولد بـ«أخبار دلوقت 0 خبر» وتفضل كده لحد ما العميل يجيب
  // /api/feed. بنكمّل الأقسام الفاضية من نفس الـfeed الجاهز (عدّى بوابة النشر أصلًا)
  // عشان الأخبار تبقى ظاهرة في الـHTML نفسه من أول تحميل.
  const readyCount = (arr) => (arr || []).filter((n) => n && n.title && n.art && String(n.art).trim()).length;
  data.games = data.games || {};
  if (readyCount(data.news) && readyCount(data.games.news) && data.games.top && data.games.top.length) return;
  try {
    const base = process.env.SITE_URL || 'https://trend24news.vercel.app';
    const r = await fetch(base + '/api/feed', { signal: AbortSignal.timeout(25000) });
    if (!r.ok) return;
    const feed = await r.json();
    const ready = (arr) => (arr || []).filter((n) => n && n.title && n.art && n.imgOk !== false);
    // أخبار collect وقت البناء ممكن تبقى موجودة بس من غير تفسير (art)، وبوابة
    // النشر في render بتحذفها كلها فالقسم يطلع صفر. بنستبدلها بالجاهزة من الـfeed
    // لو الجاهز عندنا أقل.
    if (readyCount(data.news) < ready(feed.news).length) data.news = ready(feed.news);
    if (readyCount(data.games.news) < ready(feed.gameNews).length) data.games.news = ready(feed.gameNews);
    if (!data.games.top || !data.games.top.length) data.games.top = (feed.gamesTop || []).filter((g) => g && g.title);
    console.log('fillFromFeed: news=' + readyCount(data.news) + ' gameNews=' + readyCount(data.games.news) + ' gamesTop=' + data.games.top.length);
  } catch (e) {
    console.log('fillFromFeed failed: ' + (e && e.message));
  }
}

(async () => {
  const data = await collect();
  await fillFromFeed(data);
  data.updatedAt = Date.now();
  const outDir = path.join(__dirname, 'public');
  fs.mkdirSync(outDir, { recursive: true });
  const cfg = store.load();
  cfg.live = true;
  const html = renderPage(data, cfg);
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
  fs.writeFileSync(path.join(outDir, 'feed.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(outDir, '_redirects'), redirects());
  fs.copyFileSync(path.join(__dirname, 'app-client.js'), path.join(outDir, 'app.js'));
  const heroSrc = path.join(__dirname, 'hero.jpg');
  if (fs.existsSync(heroSrc)) fs.copyFileSync(heroSrc, path.join(outDir, 'hero.jpg'));
  // ads.txt و robots.txt بيتنقلوا زي ما هما، أما sitemap.xml فبيتبني من البوابة
  // (vercel.json بيحوّله لصفحة السايت ماب الحقيقية اللي فيها كل المقالات)
  ['ads.txt','robots.txt','og.jpg'].forEach((f) => { const src = path.join(__dirname, f); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(outDir, f)); });
  console.log('wrote public/: index.html ' + Math.round(html.length / 1024) + ' KB, app.js, _redirects (' + redirects().split('\n').length + ' rules)');
})();
