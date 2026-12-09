'use strict';
const { isExplicit } = require('./filter');

const itemKey = (kind, title) => kind + '|' + String(title || '').trim();

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function nf(n) { return Number(n || 0).toLocaleString('en-US'); }
function short(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace('.0', '') + ' مليون';
  if (n >= 1000) return (n / 1000).toFixed(1).replace('.0', '') + ' ألف';
  return nf(n);
}
function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 90) return 'دلوقتي';
  if (s < 3600) return 'قبل ' + Math.round(s / 60) + ' دقيقة';
  if (s < 86400) return 'قبل ' + Math.round(s / 3600) + ' ساعة';
  if (s < 172800) return 'امبارح';
  return 'قبل ' + Math.round(s / 86400) + ' يوم';
}
function shareUrl(title, url) { return 'https://wa.me/?text=' + encodeURIComponent(title + '\n' + url); }
function clock(ts) {
  try { return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }); }
  catch { return ''; }
}

function prepare(data, cfg) {
  cfg = cfg || {};
  const sec = Object.assign({ egypt: true, matches: true, arab: true, news: true, games: true, wiki: true, world: true }, cfg.sections || {});
  const hidden = new Set(cfg.hiddenItems || []);
  const blockedSrc = new Set(cfg.blockedSources || []);
  const words = cfg.blockedWords || [];

  const allow = (kind, title, label, related) => {
    if (hidden.has(itemKey(kind, title))) return false;
    if (isExplicit(title, words)) return false;
    if (label && blockedSrc.has(label)) return false;
    if (related && related.some((t) => isExplicit(t, words))) return false;
    return true;
  };
  const trendOk = (kind, it) => allow(kind, it.title, 'ترند ' + it.countryName, (it.news || []).map((n) => n.title));
  const rerank = (arr) => arr.map((it, i) => Object.assign({}, it, { rank: i + 1 }));

  const egypt = rerank((data.egypt || []).filter((it) => trendOk('egypt', it)));
  const arab = (data.arab || []).map((c) => Object.assign({}, c, {
    trends: rerank(c.trends.filter((it) => trendOk('arab', it))),
  })).filter((c) => c.trends.length);
  const world = (data.world || []).map((c) => Object.assign({}, c, {
    trends: rerank(c.trends.filter((it) => trendOk('world', it))),
  })).filter((c) => c.trends.length);
  const news = (data.news || []).filter((n) => allow('news', n.title, n.source));
  const worldNews = (data.worldNews || []).filter((n) => allow('worldnews', n.title, n.source));
  const wiki = (data.wiki || []).filter((w) => allow('wiki', w.title, 'ويكيبيديا العربية'));
  const gamesTop = ((data.games && data.games.top) || []).filter((g) => allow('game', g.title, 'ستيم'))
    .map((g, i) => Object.assign({}, g, { rank: i + 1 }));
  const gameNews = ((data.games && data.games.news) || []).filter((n) => allow('gamenews', n.title, n.source));

  return {
    updatedAt: data.updatedAt, sections: sec,
    egypt, arab, world, news, worldNews, wiki, gamesTop, gameNews, health: data.health || [],
    fixtures: (data.fixtures && Array.isArray(data.fixtures.days)) ? data.fixtures : { days: [] },
  };
}

function hashStr(s) { let h = 0; const t = String(s || ''); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return Math.abs(h); }
function pick(arr, seed) { return arr[hashStr(seed) % arr.length]; }
function clip(t, n) {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  let c = t.slice(0, n);
  c = c.slice(0, c.lastIndexOf(' ')) || c;
  return c.replace(/[\s،,.؛:]+$/, '') + '…';
}

function trendHook(it) {
  const c = it.countryName || 'مصر';
  const rel = it.news && it.news[0];
  if (it.rank === 1) return pick(['بيتصدر البحث في ' + c + ' دلوقت', 'الكلمة الأولى في البحث في ' + c + ' النهاردة', 'كل ' + c + ' بتدور عليها دلوقت'], it.title);
  if (it.rank <= 3) return pick(['من أول ٣ كلمات الناس بتدور عليها في ' + c, 'واحدة من أول ٣ ترندات في ' + c + ' النهاردة', 'دخلت قايمة أهم ٣ في ' + c], it.title);
  if (rel && rel.title) return 'الناس بتدور عليه بعد خبر: ' + clip(rel.title, 74);
  return pick(['واحد من أهم ترندات ' + c + ' النهاردة', 'من الترندات اللي بتزيد في ' + c, 'الناس في ' + c + ' بتدور عليه كتير'], it.title);
}

function newsHook(n) {
  const t = (n.title || '') + ' ' + (n.summary || '');
  let lead;
  if (/[?؟]/.test(n.title || '')) lead = pick(['السؤال اللي في الخبر:', 'الناس بتسأل:', 'الخبر بيرد على سؤال:'], t);
  else if (/(جنيه|دولار|سعر|أسعار|غلاء|زيادة|مرتب|معاش|بورصة|اقتصاد|استثمار)/.test(t)) lead = pick(['الفلوس في الخبر ده:', 'أسعار وأرقام:', 'الخبر الاقتصادي:'], t);
  else if (/(مباراة|منتخب|الأهلي|الزمالك|الدوري|هدف|لاعب|كأس|ملعب)/.test(t)) lead = pick(['الماتش:', 'الكورة النهاردة:', 'نتيجة وملعب:'], t);
  else if (/(وفاة|توفي|مقتل|جنازة|حادث|ضحايا|إصابات|انفجار)/.test(t)) lead = pick(['خبر محتاج وقفة:', 'باختصار:', 'الخبر كامل:'], t);
  else if (/(ذكاء اصطناعي|هاتف|تطبيق|أبل|آيفون|جوجل|سامسونج|إنترنت|تحديث|واتساب)/.test(t)) lead = pick(['الجديد في التكنولوجيا:', 'تحديث مهم:', 'الخبر التقني:'], t);
  else if (/[\d٠-٩]/.test(t)) lead = pick(['فيه أرقام في الخبر:', 'الأرقام:', 'الخبر بالأرقام:'], t);
  else lead = pick(['اللي في الخبر:', 'باختصار:', 'الحكاية:'], t);
  const body = clip(n.summary || '', 112);
  if (!body) return '';
  return lead + ' ' + body;
}

function trendCard(it, big) {
  const img = it.image ? ' style="background-image:url(\'' + esc(it.image) + '\')"' : '';
  const rel = it.news && it.news[0];
  return `
  <article class="card${big ? ' big' : ''}">
    <div class="thumb${it.image ? '' : ' empty'}"${img}><span class="rank">${it.rank}</span></div>
    <div class="cbody">
      <h3><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a></h3>
      <p class="hook">${esc(trendHook(it))}</p>
      ${rel
        ? `<p class="rel"><a href="${esc(rel.url)}" target="_blank" rel="noopener">${esc(rel.title)}</a>${rel.source ? ` <span class="src">— ${esc(rel.source)}</span>` : ''}</p>`
        : ''}
      <div class="meta">
        <span class="heat">${esc(it.trafficLabel || 'ترند')} بحث</span>
        <a class="wa" href="${esc(shareUrl(it.title, it.url))}" target="_blank" rel="noopener" aria-label="شير على واتساب">شير</a>
      </div>
    </div>
  </article>`;
}

function trendRow(it) {
  return `<li class="row">
    <span class="n">${it.rank}</span>
    <a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>
    <span class="t">${esc(it.trafficLabel || '')}</span>
  </li>`;
}

function newsItem(n) {
  return `<li class="nrow">
    <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
    ${newsHook(n) ? `<p class="nhook">${esc(newsHook(n))}</p>` : ''}
    <span class="nmeta"><span class="badge">${esc(n.source)}</span>${n.publishedAt ? '<span class="tm">' + ago(n.publishedAt) + '</span>' : ''}</span>
  </li>`;
}

function designCss(cfg) {
  const d = Object.assign({ scale: 100, density: 'normal', accent: '#e11d2e', accent2: '#f97316', radius: 16 }, (cfg && cfg.design) || {});
  const safe = (v, re, dflt) => (re.test(String(v || '')) ? String(v) : dflt);
  const accent = safe(d.accent, /^#[0-9a-fA-F]{6}$/, '#e11d2e');
  const accent2 = safe(d.accent2, /^#[0-9a-fA-F]{6}$/, '#f97316');
  const scale = Math.min(140, Math.max(80, Number(d.scale) || 100));
  const radius = Math.min(28, Math.max(0, Number.isFinite(Number(d.radius)) ? Number(d.radius) : 16));
  return `:root{--hot:${accent};--hot2:${accent2};--radius:${radius}px}html{font-size:${scale}%}`;
}


const LOGO = (kind, id) => 'https://imagecache.365scores.com/image/upload/f_png,w_64,h_64,c_limit,q_auto:eco/v1/' + kind + '/' + encodeURIComponent(id);
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function stateBadge(m) {
  if (m.status === 'live') return '<span class="mbadge live" data-role="state">مباشر</span>';
  if (m.status === 'ended') return '<span class="mbadge done" data-role="state">انتهت</span>';
  const t = String(m.statusText || '').trim();
  if (!t || t === 'لم تبدأ') return '';
  return '<span class="mbadge" data-role="state">' + esc(t) + '</span>';
}

function matchRow(m) {
  const score = m.score && m.score.h != null && m.score.a != null ? m.score.h + ' - ' + m.score.a : '';
  const watch = m.watch
    ? `<a class="mwatch" href="${esc(encodeURI(m.watch))}" target="_blank" rel="noopener">beIN</a>`
    : '<span class="mnowatch">—</span>';
  return `<li class="mrow" data-mid="${esc(m.id)}" data-status="${esc(m.status)}">
    <span class="mteams">
      <span class="mteam home"><span>${esc(m.home)}</span>${m.homeId ? `<img src="${esc(LOGO('Competitors', m.homeId))}" alt="" loading="lazy" width="26" height="26">` : ''}</span>
      <span class="mscore" data-role="score">${esc(score)}</span>
      <span class="mteam away">${m.awayId ? `<img src="${esc(LOGO('Competitors', m.awayId))}" alt="" loading="lazy" width="26" height="26">` : ''}<span>${esc(m.away)}</span></span>
    </span>
    <span class="mstate">${stateBadge(m)}<em class="mtime">${esc(m.kickoff)}</em></span>
    <span class="mside">${watch}</span>
  </li>`;
}

function dayStrip(days, selected) {
  const chips = days.map((d) => `<button class="dchip${d.date === selected ? ' on' : ''}" data-d="${esc(d.date)}" type="button">
      <b>${esc(d.dayNum)}</b><i>${esc(d.dayName)}</i></button>`).join('');
  return `<div class="mstrip"><button class="dnav" data-dir="-1" type="button" aria-label="أيام قبل">›</button>
    <div class="dchips" id="dchips">${chips}</div>
    <button class="dnav" data-dir="1" type="button" aria-label="أيام بعد">‹</button></div>`;
}

function matchesSection(fx) {
  const day = (fx.days || [])[0] || { matches: [], date: '', label: 'النهاردة' };
  const matches = day.matches || [];
  const comps = [];
  const byComp = new Map();
  for (const m of matches) {
    if (!byComp.has(m.compId)) { byComp.set(m.compId, { id: m.compId, name: m.comp, matches: [] }); comps.push(byComp.get(m.compId)); }
    byComp.get(m.compId).matches.push(m);
  }
  const strip = dayStrip(fx.strip || [], day.date);
  const filter = `<div class="mctl">
      <select class="msel" id="mcompsel" aria-label="كل البطولات">
        <option value="all">كل البطولات</option>
        ${comps.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
      </select>
      <button class="mlive" id="mlivetoggle" type="button"><span class="dot"></span>مباشر اليوم</button>
      <span class="mcount">${matches.length} مباراة · ${comps.length} بطولة</span>
    </div>`;

  if (!matches.length) {
    return `<section id="sec-matches" data-day="${esc(day.date)}">
      <div class="mtop"><h2 id="matches"><svg class="calico" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg> مباريات اليوم</h2></div>
      <p class="sub"><b class="tz">كل التوقيتات بتوقيت القاهرة</b></p>
      ${strip}${filter}
      <p class="mempty">مفيش مباريات في الدوري المصري والدوريات الكبيرة في اليوم ده.</p>
    </section>`;
  }

  const cards = comps.map((c) => `
    <div class="mcard" data-comp="${esc(c.id)}">
      <div class="mcardhead"><span class="cname">${esc(c.name)}</span>${c.id ? `<img src="${esc(LOGO('Competitions', c.id))}" alt="" loading="lazy" width="22" height="22">` : ''}</div>
      <ul class="mlist">${c.matches.map(matchRow).join('')}</ul>
    </div>`).join('');

  return `<section id="sec-matches" data-day="${esc(day.date)}">
    <div class="mtop"><h2 id="matches"><svg class="calico" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg> مباريات اليوم</h2>
      <span class="mdaylabel">${esc(day.label || '')} · ${esc(day.dateLabel || '')}</span></div>
    <p class="sub"><b class="tz">كل التوقيتات بتوقيت القاهرة</b> · المشاهدة على صفحة beIN الرسمية</p>
    ${strip}${filter}
    <div class="mcards">${cards}</div>
  </section>`;
}

const CSS = `
:root{--bg:#ffffff;--bg2:#f7f8fa;--card:#ffffff;--line:#e6e9ef;--txt:#0a0d12;--dim:#5c6774;--hot:#e11d2e;--hot2:#f97316;--ok:#0f9d58;--radius:16px}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--txt);font-family:"Segoe UI",Tahoma,"Noto Sans Arabic","Helvetica Neue",system-ui,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:inherit;text-decoration:none}
.wrap{max-width:1080px;margin:0 auto;padding:0 14px}
header.top{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.94);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
header.top .wrap{display:flex;align-items:center;justify-content:space-between;height:58px;gap:10px}
.brand{display:flex;align-items:baseline;gap:8px;font-weight:800;letter-spacing:-.2px;white-space:nowrap}
.brand svg{width:21px;height:21px;fill:url(#g1);align-self:center}
.brand-ar{font-size:20px;color:#0a0d12}
.brand-en{font-size:12.5px;font-weight:700;color:var(--dim);letter-spacing:.4px;text-transform:uppercase}
.nav{display:flex;gap:8px;overflow-x:auto;padding:8px 0 10px;scrollbar-width:none;border-bottom:1px solid var(--line)}
.nav::-webkit-scrollbar{display:none}
.nav a{flex:0 0 auto;font-size:12.5px;color:#344054;background:#f2f4f7;border:1px solid var(--line);border-radius:999px;padding:4px 12px}
.nav a:hover{color:#0a0d12;border-color:#cfd6e0;background:#eaeef3}
.live{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dim);white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 0 rgba(15,157,88,.5);animation:pulse 2s infinite}
@keyframes pulse{70%{box-shadow:0 0 0 7px rgba(15,157,88,0)}100%{box-shadow:0 0 0 0 rgba(15,157,88,0)}}
main{padding:18px 0 40px}
h1{font-size:25px;margin:0 0 4px;letter-spacing:-.4px;color:#0a0d12}
h1 span{color:var(--hot)}
.sub{color:var(--dim);font-size:13px;margin:0 0 16px}
h2{font-size:18px;margin:30px 0 12px;display:flex;align-items:center;gap:8px;color:#0a0d12}
h2::before{content:"";width:4px;height:18px;border-radius:4px;background:linear-gradient(180deg,var(--hot),var(--hot2))}
.grid{display:grid;grid-template-columns:1fr;gap:12px}
@media(min-width:700px){.grid{grid-template-columns:repeat(2,1fr)}h1{font-size:31px}}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;display:flex;flex-direction:column;transition:transform .15s,box-shadow .15s,border-color .15s;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.card:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(16,24,40,.10);border-color:#d6dbe4}
.thumb{position:relative;height:132px;background-size:cover;background-position:center;background-color:#eef1f5}
.card.big .thumb{height:190px}
@media(min-width:700px){.card.big{grid-column:1/-1}.card.big .thumb{height:300px}.card.big h3{font-size:23px}}
.thumb.empty{background:linear-gradient(135deg,#eef1f5,#f7f8fa)}
.rank{position:absolute;top:10px;inset-inline-start:10px;background:rgba(10,13,18,.78);color:#fff;font-weight:800;font-size:13px;border-radius:999px;padding:2px 9px;backdrop-filter:blur(4px)}
.cbody{padding:12px 14px 14px;display:flex;flex-direction:column;gap:7px;flex:1}
.card h3{margin:0;font-size:16px;line-height:1.45;font-weight:800;color:#0a0d12}
.card.big h3{font-size:18px}
.hero{position:relative;margin:12px 0 6px;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:#fff;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.heroimg{display:block;width:100%;height:158px;object-fit:cover;object-position:center;transform:scaleX(-1);opacity:.95}
.herotext{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:16px 18px;background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.86) 42%,rgba(255,255,255,.97) 100%)}
.heroh{margin:0;font-size:19px;font-weight:800;color:#0a0d12;letter-spacing:-.2px}
.herosub{margin:0;font-size:12.5px;line-height:1.6;color:#475467;max-width:270px}
@media(min-width:760px){.heroimg{height:190px}.heroh{font-size:24px}.herosub{font-size:14px;max-width:420px}.herotext{padding:22px 26px}}
.keyrow{display:flex;justify-content:flex-start;margin-top:10px}
.keylink{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;color:#98a2b3;border:1px solid #e6e9ef;background:#fbfcfd}
.keylink:hover{color:#475467;border-color:#cfd6e0;background:#f2f4f7}
.hook{margin:0;font-size:13px;line-height:1.5;color:#b42318;font-weight:700}
.hook span{color:#0a0d12;font-weight:600}
.rel{margin:0;font-size:12.5px;color:var(--dim);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rel a{color:#344054}
.src{color:#8a94a3}
.meta{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px}
.heat{font-size:12px;font-weight:800;color:#b42318;background:#fff1f0;border:1px solid #fecdca;border-radius:999px;padding:2px 9px}
.wa{font-size:12px;color:var(--dim);border:1px solid var(--line);border-radius:999px;padding:2px 10px}
.wa:hover{color:var(--ok);border-color:#a7e3c4}
ul.list{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;box-shadow:0 1px 2px rgba(16,24,40,.04)}
.row{display:flex;align-items:center;gap:10px;padding:11px 13px;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row .n{width:22px;color:#98a2b3;font-weight:800;font-size:13px;text-align:center;flex:0 0 22px}
.row a{flex:1;font-size:15px;font-weight:700;color:#0a0d12}
.row .t{font-size:11.5px;color:#b42318;font-weight:700;white-space:nowrap}
.chips{display:flex;gap:8px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;font-size:13px;padding:6px 13px;border-radius:999px;border:1px solid var(--line);background:#f2f4f7;color:#344054;cursor:pointer;font-family:inherit}
.chip.on{background:linear-gradient(135deg,var(--hot),var(--hot2));border-color:transparent;color:#fff;font-weight:800}
.cblock{margin-bottom:14px}
.cblock h3{margin:0 0 8px;font-size:15px;color:#0a0d12;display:flex;justify-content:space-between;align-items:baseline;font-weight:800}
.cblock h3 em{font-style:normal;font-size:11.5px;color:#98a2b3;font-weight:600}
.nrow{display:flex;flex-direction:column;gap:5px;padding:12px 13px;border-bottom:1px solid var(--line)}
.nrow:last-child{border-bottom:0}
.nrow>a{font-size:15.5px;font-weight:800;line-height:1.45;color:#0a0d12}
.nrow .nhook{margin:0;font-size:13px;line-height:1.55;color:#475467;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.nmeta{display:flex;gap:8px;align-items:center;font-size:11.5px;color:#8a94a3}
.badge{background:#f2f4f7;border:1px solid var(--line);border-radius:6px;padding:0 6px;color:#475467;font-weight:700}
.games{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
@media(min-width:700px){.games{grid-template-columns:repeat(4,1fr)}}
.gitem{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;transition:border-color .15s,box-shadow .15s;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.gitem:hover{border-color:#d6dbe4;box-shadow:0 8px 20px rgba(16,24,40,.08)}
.gitem img{width:100%;aspect-ratio:460/215;object-fit:cover;display:block;background:#eef1f5}
.gitem .gt{padding:8px 10px;font-size:13px;font-weight:800;line-height:1.35;color:#0a0d12}
.gitem .gv{display:block;font-size:11.5px;color:#b42318;font-weight:800;margin-top:2px}
.wiki{display:grid;grid-template-columns:1fr;gap:10px}
@media(min-width:700px){.wiki{grid-template-columns:repeat(2,1fr)}}
.witem{display:flex;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px;box-shadow:0 1px 2px rgba(16,24,40,.04)}
.witem img{width:52px;height:52px;border-radius:10px;object-fit:cover;flex:0 0 52px;background:#eef1f5}
.witem .wt{flex:1;font-size:14px;font-weight:800;line-height:1.4;color:#0a0d12}
.witem .wv{font-size:11.5px;color:#b42318;font-weight:700}
footer{margin-top:34px;border-top:1px solid var(--line);background:var(--bg2);padding:18px 0 34px;color:#667085;font-size:12px}
footer b{color:#0a0d12;font-weight:800}
.health{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.health span{font-size:11px;border:1px solid var(--line);border-radius:6px;padding:1px 6px;background:#fff}
.health .bad{color:#b42318;border-color:#fecdca;background:#fff1f0}

.mtop{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.mtop h2{margin:30px 0 6px}
.mtop h2::before{display:none}
.calico{vertical-align:-3px;color:var(--hot)}
.mdaylabel{font-size:12.5px;color:var(--dim)}
.mstrip{display:flex;align-items:center;gap:6px;margin:10px 0 8px}
.dchips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px}
.dchips::-webkit-scrollbar{display:none}
.dchip{flex:0 0 auto;min-width:52px;display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 8px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--txt);cursor:pointer;font-family:inherit}
.dchip b{font-size:15px;font-weight:800;line-height:1}
.dchip i{font-size:10.5px;font-style:normal;color:var(--dim)}
.dchip.on{background:var(--hot);border-color:var(--hot);color:#fff}
.dchip.on i{color:#ffe3e3}
.dnav{flex:0 0 auto;width:28px;height:28px;border-radius:50%;border:1px solid var(--line);background:var(--card);color:var(--dim);font-size:16px;line-height:1;cursor:pointer}
.mctl{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 12px}
.msel{font-family:inherit;font-size:13px;padding:6px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--txt)}
.mlive{display:inline-flex;align-items:center;gap:6px;font-family:inherit;font-size:12.5px;padding:6px 11px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--txt);cursor:pointer}
.mlive .dot{width:7px;height:7px;border-radius:50%;background:var(--hot)}
.mlive.on{background:var(--hot);border-color:var(--hot);color:#fff}
.mlive.on .dot{background:#fff}
.mcount{margin-inline-start:auto;font-size:12.5px;color:var(--dim)}
.mcards{display:grid;gap:12px}
.mcard{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--card)}
.mcardhead{display:flex;align-items:center;gap:8px;background:#0b0d12;color:#fff;padding:8px 12px;font-weight:800;font-size:14px}
.mcardhead img{width:22px;height:22px;border-radius:50%;background:#fff}
.mlist{list-style:none;margin:0;padding:0}
.mrow{display:flex;align-items:center;gap:6px;padding:7px 10px;border-top:1px solid var(--line)}
.mrow:first-child{border-top:0}
.mside{flex:0 0 44px;text-align:center;font-size:10px;color:var(--dim);white-space:nowrap}
.mwatch{font-size:10px;font-weight:800;color:var(--hot);border:1px solid var(--line);border-radius:999px;padding:1px 6px;text-decoration:none;white-space:nowrap}
.mnowatch{color:#c9d1da}
.mstate{flex:0 0 auto;display:flex;align-items:center;gap:4px;white-space:nowrap}
.mbadge{font-size:10px;border:1px solid var(--line);border-radius:7px;padding:1px 5px;color:var(--dim);white-space:nowrap;line-height:1.5}
.mbadge.live{background:var(--hot);border-color:var(--hot);color:#fff;font-weight:800}
.mbadge.done{background:var(--bg2);color:var(--txt)}
.mtime{font-style:normal;font-size:11px;color:var(--txt);font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.mteams{flex:1 1 auto;display:flex;align-items:center;gap:4px;min-width:0}
.mteam{flex:1 1 0;display:flex;align-items:center;gap:4px;min-width:0;font-size:12px;font-weight:700;line-height:1.2}
.mteam.home{justify-content:flex-start;text-align:start}
.mteam.away{justify-content:flex-end;text-align:end}
.mteam img{width:19px;height:19px;object-fit:contain;flex:0 0 auto}
.mteam span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mscore{flex:0 0 auto;font-weight:800;font-size:12.5px;font-variant-numeric:tabular-nums;min-width:30px;text-align:center;color:var(--txt);white-space:nowrap}
#sec-matches.liveonly .mrow:not([data-status="live"]){display:none}
#sec-matches.liveonly .mcard:not(:has(.mrow[data-status="live"])){display:none}
body.density-compact .mrow{padding:8px 10px}
@media(max-width:400px){.mrow{gap:5px;padding:6px 8px}.mside{flex:0 0 40px}.mteam{font-size:11.5px}.mteam img{width:18px;height:18px}}
.mempty{border:1px dashed var(--line);border-radius:var(--radius);padding:16px;color:var(--dim);background:var(--card)}
@media(max-width:520px){.mrow{grid-template-columns:48px 1fr auto;gap:8px;padding:10px 11px}.mteams{font-size:14px}.mwatch{font-size:11px;padding:2px 7px}}

`;

function renderPage(data, cfg) {
  const d = prepare(data, cfg);
  const top = d.egypt.slice(0, 5);
  const rest = d.egypt.slice(5);
  const heroImg = (top[0] && top[0].image) || '';
  const updated = clock(d.updatedAt);
  const s = d.sections;
  const navLinks = [
    s.egypt ? '<a href="#egypt">ترند مصر</a>' : '',
    s.matches ? '<a href="#matches">مباريات اليوم</a>' : '',
    s.arab ? '<a href="#arab">الخليج والعالم العربي</a>' : '',
    s.news ? '<a href="#news">أخبار العرب</a>' : '',
    s.games ? '<a href="#games">الألعاب</a>' : '',
    s.wiki ? '<a href="#wiki">الأكثر قراءة</a>' : '',
    s.world ? '<a href="#world">ترند الأجانب</a>' : '',
  ].join('');

  const jsonld = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: 'ترند مصر دلوقت',
    itemListElement: top.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.title, url: t.url })),
  };

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>ترند ٢٤ | Trend 24 — ترند مصر والخليج والعالم لحظة بلحظة</title>
<meta name="description" content="ترند ٢٤ — ترند مصر الأول، وبعده ترند الخليج والعالم العربي، وأخبار الساعة، والأكثر قراءة، ثم ترند الأجانب. بيتجمع أوتوماتيك كل شوية.">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ترند ٢٤">
<meta property="og:title" content="ترند ٢٤ | Trend 24 — ترند مصر دلوقت">
<meta property="og:description" content="أكتر الكلمات بحثًا في مصر والخليج والعالم العربي، بتتحدث أوتوماتيك.">
${heroImg ? `<meta property="og:image" content="${esc(heroImg)}">` : ''}
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<style>${CSS}</style><style>${designCss(cfg)}</style>
</head>
<body class="density-${esc(((cfg && cfg.design) || {}).density || 'normal')}" data-updated="${d.updatedAt}">
<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4d4f"/><stop offset="1" stop-color="#ff9f43"/></linearGradient></defs></svg>
<header class="top"><div class="wrap">
  <a class="brand" href="/"><svg viewBox="0 0 24 24"><path d="M12 2c1.6 4.2-1.2 5.6-1.2 8.2 0 1.4 1 2.3 2.1 2.3 1.6 0 2.4-1.5 2.2-3 2 1.6 3.4 3.7 3.4 6.1A6.5 6.5 0 0 1 12 22a6.5 6.5 0 0 1-6.5-6.4c0-4.6 4.9-6.7 6.5-13.6z"/></svg><span class="brand-ar">ترند ٢٤</span><span class="brand-en">Trend 24</span></a>
  <div class="live"><span class="dot"></span>آخر تحديث ${esc(updated)}</div>
</div>
${navLinks ? `<div class="wrap"><nav class="nav">${navLinks}</nav></div>` : ''}
</header>

<div class="wrap"><section class="hero">
  <img class="heroimg" src="/hero.jpg" alt="ترند ٢٤ - Trend 24" width="1600" height="686">
  <div class="herotext">
    <p class="heroh">اللي الناس بتتكلم عنه دلوقت</p>
    <p class="herosub">ترند مصر والخليج والعالم العربي، وأخبار اليوم، وأول ٢٠ لعبة على ستيم — كل ده في صفحة واحدة وبيتحدث لوحده.</p>
  </div>
</section></div>

<main class="wrap" id="live">
<section id="sec-egypt">${s.egypt && top.length ? `  <h1 id="egypt">ترند <span>مصر</span> دلوقت</h1>
  <p class="sub">أكتر الكلمات بحثًا على جوجل في مصر آخر ٢٤ ساعة — ${cfg && cfg.live ? 'الصفحة بتجيب الترند الجديد أول ما تفتحها.' : 'الموقع بيجمع لوحده وبيتحدث كل ١٠ دقايق.'}</p>
  <div class="grid">${top.map((t, i) => trendCard(t, i === 0)).join('')}</div>
${rest.length ? `  <h2>باقي ترند مصر</h2><ul class="list">${rest.map(trendRow).join('')}</ul>` : ''}` : ''}</section>

${s.matches ? matchesSection(d.fixtures) : ''}

<section id="sec-arab">${s.arab && d.arab.length ? `  <h2 id="arab">ترند الخليج والعالم العربي</h2>
  <div class="chips" id="chips">
    ${d.arab.map((c, i) => `<button class="chip${i === 0 ? ' on' : ''}" data-code="${c.code}">${esc(c.name)}</button>`).join('')}
    <button class="chip" data-code="all">كل الدول</button>
  </div>
  ${d.arab.map((c, i) => `
  <div class="cblock" data-code="${c.code}"${i === 0 ? '' : ' hidden'}>
    <h3>${esc(c.name)} <em>${c.trends.length} ترند</em></h3>
    <ul class="list">${c.trends.slice(0, 5).map(trendRow).join('')}</ul>
  </div>`).join('')}` : ''}</section>

<section id="sec-news">${s.news && d.news.length ? `  <h2 id="news">أخبار العرب دلوقت</h2>
  <ul class="list">${d.news.slice(0, 16).map(newsItem).join('')}</ul>` : ''}</section>

<section id="sec-games">${s.games && (d.gamesTop.length || d.gameNews.length) ? `  <h2 id="games">الألعاب</h2>
  <p class="sub">الألعاب اللي الناس بتلعبها دلوقت على ستيم، وآخر أخبار الجيمنج.</p>
  ${d.gamesTop.length ? `<div class="games">${d.gamesTop.map((g) => `
    <a class="gitem" href="${esc(g.url)}" target="_blank" rel="noopener">
      ${g.image ? `<img src="${esc(g.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <span class="gt">${esc(g.title)}<span class="gv"><b>${short(g.players)}</b> بيلعبوها دلوقت</span></span>
    </a>`).join('')}</div>` : ''}
  ${d.gameNews.length ? `<ul class="list" style="margin-top:12px">${d.gameNews.slice(0, 10).map(newsItem).join('')}</ul>` : ''}` : ''}</section>

<section id="sec-wiki">${s.wiki && d.wiki.length ? `  <h2 id="wiki">الأكثر قراءة على ويكيبيديا العربية</h2>
  <div class="wiki">${d.wiki.map((w) => `
    <a class="witem" href="${esc(w.url)}" target="_blank" rel="noopener">
      ${w.image ? `<img src="${esc(w.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<img alt="" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E">'}
      <span class="wt">${esc(w.title)}<br><span class="wv">${short(w.views)} قراءة</span></span>
    </a>`).join('')}</div>` : ''}</section>

<section id="sec-world">${s.world && (d.world.length || d.worldNews.length) ? `  <h2 id="world">بعد كده: ترند الأجانب</h2>
  ${d.world.map((c) => `
  <div class="cblock">
    <h3>${esc(c.name)} <em>Google Trends</em></h3>
    <ul class="list">${c.trends.slice(0, 5).map(trendRow).join('')}</ul>
  </div>`).join('')}
  ${d.worldNews.length ? `<ul class="list">${d.worldNews.slice(0, 6).map(newsItem).join('')}</ul>` : ''}` : ''}</section>

  <footer>
    <div>آخر تحديث ${esc(updated)} بتوقيت القاهرة · ${cfg && cfg.live ? 'بتتحدث لوحدها أول ما تفتح الصفحة' : 'بيتحدث لوحده كل ١٠ دقايق'}</div>
    <div class="health">${d.health.map((h) => `<span class="${h.ok ? '' : 'bad'}">${esc(h.name)} ${h.ok ? h.count : 'متعطل'}</span>`).join('')}</div>
    <div class="fname"><b>ترند ٢٤</b> (Trend 24) — بيجمع من جوجل ترند (مصر والخليج والعالم العربي والعالم)، الجزيرة، BBC عربي، CNN عربي، جوجل نيوز، اليوم السابع، تروجيمنج وVGA4A وعرب هاردوير للألعاب، ستيم، وويكيبيديا العربية.</div>
    ${cfg && cfg.live ? '' : `<div class="keyrow"><a class="keylink" href="/admin" aria-label="لوحة التحكم" title="لوحة التحكم"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3m-3 0h3v3"/></svg></a></div>`}
  </footer>
</main>
<script>
(function(){
  var chips=document.getElementById('chips');
  var blocks=[].slice.call(document.querySelectorAll('.cblock[data-code]'));
  function apply(code){ blocks.forEach(function(el){el.hidden = code!=='all' && el.dataset.code!==code;}); }
  if(chips){
    chips.addEventListener('click',function(e){
      var b=e.target.closest('.chip'); if(!b) return;
      [].forEach.call(chips.children,function(c){c.classList.toggle('on',c===b)});
      apply(b.dataset.code);
    });
    var active=chips.querySelector('.chip.on'); if(active) apply(active.dataset.code);
  }
  // قسم المباريات: أيام، فلتر بطولات، ومباشر
  document.addEventListener('click',function(e){
    var chip=e.target.closest('.dchip');
    var sec=document.getElementById('sec-matches');
    if(chip && sec && chip.dataset.d && chip.dataset.d!==sec.dataset.day){
      var d=chip.dataset.d;
      fetch('/matches?d='+encodeURIComponent(d)).then(function(r){return r.ok?r.text():null}).then(function(html){
        if(!html) return;
        var tmp=document.createElement('div'); tmp.innerHTML=html;
        var fresh=tmp.querySelector('#sec-matches');
        var cur=document.getElementById('sec-matches');
        if(fresh&&cur) cur.parentNode.replaceChild(fresh,cur);
      }).catch(function(){});
      return;
    }
    var nav=e.target.closest('.dnav');
    if(nav){ var box=document.getElementById('dchips'); if(box) box.scrollBy({left:(nav.dataset.dir==='1'?-1:1)*160,behavior:'smooth'}); }
    var lv=e.target.closest('#mlivetoggle');
    if(lv && sec){ sec.classList.toggle('liveonly'); lv.classList.toggle('on'); }
  });
  document.addEventListener('change',function(e){
    if(e.target.id!=='mcompsel') return;
    var sec=document.getElementById('sec-matches'); if(!sec) return;
    var v=e.target.value;
    [].forEach.call(sec.querySelectorAll('.mcard'),function(c){ c.hidden = (v!=='all' && c.dataset.comp!==v); });
  });

  // خلّي يوم النهاردة في نص شريط الأيام
  (function(){
    var box=document.getElementById('dchips'); if(!box) return;
    var on=box.querySelector('.dchip.on'); if(!on) return;
    box.scrollLeft = on.offsetLeft - (box.clientWidth/2) + (on.clientWidth/2);
  })();

  var stamp=document.body.dataset.updated;
  setInterval(function(){
    if(document.hidden) return;
    fetch('/api/feed',{headers:{accept:'application/json'}}).then(function(r){return r.ok?r.json():null}).then(function(j){
      if(j && String(j.updatedAt)!==String(stamp)) location.reload();
    }).catch(function(){});
  },180000);

  // نتيجة الماتشات الحية: تحديث كل 30 ثانية
  var rows=[].slice.call(document.querySelectorAll('.mrow[data-mid]'));
  if(rows.length){
    var tick=function(){
      if(document.hidden) return;
      fetch('/api/fixtures',{headers:{accept:'application/json'}}).then(function(r){return r.ok?r.json():null}).then(function(j){
        if(!j||!j.days) return;
        j.days.forEach(function(day){(day.matches||[]).forEach(function(m){
          var row=document.querySelector('.mrow[data-mid="'+m.id+'"]'); if(!row) return;
          var st=row.querySelector('[data-role=state]');
          var sc=row.querySelector('[data-role=score]');
          var txt=m.status==='live'?'مباشر':m.status==='ended'?'انتهت':(m.statusText||'لم تبدأ');
          if(st){ st.textContent=txt; st.className='mbadge'+(m.status==='live'?' live':m.status==='ended'?' done':''); }
          var val=(m.score&&m.score.h!=null&&m.score.a!=null)?(m.score.h+' - '+m.score.a):'';
          var box=row.querySelector('.mteams');
          if(val){
            if(!sc){ sc=document.createElement('span'); sc.className='mscore'; sc.setAttribute('data-role','score'); var aw=box.querySelector('.mteam.away'); box.insertBefore(sc, aw||null); }
            if(sc.textContent!==val) sc.textContent=val;
          } else if(sc){ sc.parentNode.removeChild(sc); }
          row.setAttribute('data-status',m.status);
        });});
      }).catch(function(){});
    };
    setInterval(tick,30000);
    document.addEventListener('visibilitychange',function(){ if(!document.hidden) tick(); });
  }
})();
</script>
${cfg && cfg.live ? '<script src="/app.js" defer></script>' : ''}
<script type="application/ld+json">${JSON.stringify(jsonld)}</script>
</body>
</html>`;
}

module.exports = { renderPage, prepare, matchesSection, itemKey, esc, CSS };
