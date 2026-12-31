'use strict';
const { isExplicit } = require('./filter');
const images = require('./images');

const itemKey = (kind, title) => kind + '|' + String(title || '').trim();

// سطر مصدر الصورة: يتكتب من دومين الصورة نفسها، مش من اسم مصدر الخبر.
// ٢٧ ديسمبر: كان بيكتب اسم مصدر الصفحة، فصورة من الشروق كانت بتتكتب «بوابة الأهرام».
// القاعدة: لو الصورة من نفس دومين الخبر نكتب اسم المصدر، ولو من دومين معروف نكتب اسمه،
// ولو مش معروف مفيش اسم بيتكتب خالص وبيتحول لـ«صورة توضيحية».
const IMG_HOSTS = {
  'wikimedia.org': 'ويكيميديا',
  'wikipedia.org': 'ويكيميديا',
  'youm7.com': 'اليوم السابع',
  'shorouknews.com': 'بوابة الشروق',
  'ahram.org.eg': 'بوابة الأهرام',
  'almasryalyoum.com': 'المصري اليوم',
  'masrawy.com': 'مصراوي',
  'elwatannews.com': 'الوطن',
  'cnn.io': 'CNN عربي',
  'bbci.co.uk': 'BBC',
  'aljazeera.net': 'الجزيرة نت',
  'okaz.com.sa': 'عكاظ',
  'arabhardware.net': 'عرب هاردوير',
  'yimg.com': 'Yahoo',
  'ytimg.com': 'يوتيوب',
  'skynewsarabia.com': 'سكاي نيوز عربية',
  'copts-united.com': 'أقباط يونايتد',
  'gstatic.com': 'جوجل',
  'googleusercontent.com': 'جوجل',
};
function hostOf(u) {
  try { return String(new URL(String(u || '')).hostname || '').toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}
function registrable(h) {
  const p = String(h || '').split('.').filter(Boolean);
  if (p.length < 2) return p.join('.');
  const two = p.slice(-2).join('.');
  return /^(co|com|org|net|gov|edu)\.[a-z]{2}$/.test(two) ? p.slice(-3).join('.') : two;
}
function imgCredit(it, img) {
  const h = hostOf(img);
  if (!h) return '';
  const srcHost = hostOf(it.sourceUrl || it.url);
  if (srcHost && registrable(srcHost) === registrable(h)) return String(it.source || '').trim();
  for (const k of Object.keys(IMG_HOSTS)) {
    if (h === k || h.endsWith('.' + k)) return IMG_HOSTS[k];
  }
  return '';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const BRAND_SVG = `<svg class="logo-svg" viewBox="0 0 218.22 148.11" role="img" aria-label="ترند ٢٤ — TREND 24"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e11d2e"/><stop offset="1" stop-color="#ff7a33"/></linearGradient></defs><rect x="3" y="12.91" width="68" height="68" rx="20" fill="url(#lg)"/><g transform="translate(11.68,61.91)"><path fill="#fff" d="M4.4 0.0V-16.4Q4.4 -18.88 5.1 -20.38Q5.8 -21.88 6.960000000000001 -22.66Q8.120000000000001 -23.44 9.580000000000002 -23.72Q11.040000000000001 -24.0 12.600000000000001 -24.0Q14.16 -24.0 15.6 -24.0V-20.0H12.4Q11.28 -20.0 10.379999999999999 -19.72Q9.48 -19.44 8.940000000000001 -18.68Q8.4 -17.92 8.4 -16.4V0.0Z M25.36 0.0Q24.36 0.0 23.7 -0.44Q23.04 -0.88 22.72 -1.54Q22.4 -2.2 22.4 -2.84Q22.4 -3.84 22.9 -4.76Q23.4 -5.68 23.92 -6.2L28.36 -10.68L24.84 -13.44Q24.32 -13.84 23.740000000000002 -14.66Q23.16 -15.48 23.16 -16.64Q23.16 -17.68 23.66 -18.4Q24.16 -19.12 25.0 -19.76L31.96 -24.88L34.36 -21.68L25.92 -15.48L26.0 -17.72L33.96 -11.0L26.08 -2.68L25.52 -4.0H37.6V0.0Z"/></g><g transform="translate(82.0,62.23)"><path fill="currentColor" d="M51.7 -9.3Q51.7 -4.5 51.1 -2.25Q50.5 0.0 49.0 0.0Q45.1 0.0 41.05 -1.9500000000000002Q37.0 -3.9000000000000004 33.5 -7.800000000000001Q32.300000000000004 -5.9 29.8 -2.3000000000000003Q27.200000000000003 -1.1 22.950000000000003 -0.30000000000000004Q18.7 0.5 13.8 0.5Q7.7 0.5 3.0 -0.8Q3.4000000000000004 -10.0 6.300000000000001 -18.6Q11.5 -18.1 15.200000000000001 -18.1Q21.1 -18.1 26.200000000000003 -19.200000000000003Q20.8 -28.8 14.200000000000001 -37.300000000000004L28.0 -49.0Q31.6 -43.900000000000006 33.85 -39.300000000000004Q36.1 -34.7 39.1 -27.5Q40.7 -23.8 41.900000000000006 -22.0Q43.1 -20.200000000000003 44.7 -19.400000000000002Q46.300000000000004 -18.6 49.0 -18.6Q50.6 -18.6 51.150000000000006 -16.3Q51.7 -14.0 51.7 -9.3Z M73.2 -21.1Q73.2 -15.700000000000001 72.15 -10.9Q71.1 -6.1000000000000005 69.1 -2.9000000000000004Q60.0 0.0 49.0 0.0Q47.5 0.0 46.9 -2.25Q46.3 -4.5 46.3 -9.3Q46.3 -14.0 46.849999999999994 -16.3Q47.4 -18.6 49.0 -18.6Q55.3 -18.6 58.7 -19.5Q57.7 -23.700000000000003 55.3 -30.5L71.4 -34.2Q73.2 -28.5 73.2 -21.1ZM51.0 -46.50000000000001Q51.3 -47.800000000000004 52.55 -50.050000000000004Q53.8 -52.300000000000004 55.4 -54.150000000000006Q57.0 -56.00000000000001 58.2 -56.2Q59.3 -56.400000000000006 61.55 -55.2Q63.8 -54.00000000000001 65.75 -52.25000000000001Q67.7 -50.50000000000001 67.9 -49.50000000000001Q68.3 -48.00000000000001 65.65 -44.25000000000001Q63.0 -40.50000000000001 61.2 -39.300000000000004Q59.1 -40.10000000000001 55.7 -42.45Q52.3 -44.800000000000004 51.0 -46.50000000000001Z M105.4 -9.3Q105.4 -4.5 104.80000000000001 -2.25Q104.2 0.0 102.7 0.0Q100.0 0.0 95.30000000000001 -0.8Q93.4 4.4 89.9 12.100000000000001Q87.60000000000001 17.1 85.45000000000002 21.05Q83.30000000000001 25.0 82.80000000000001 25.6Q79.10000000000001 24.3 74.0 20.700000000000003Q69.8 17.8 67.7 15.4Q73.7 7.2 78.2 -0.7000000000000001Q83.2 -9.600000000000001 86.4 -19.5L87.30000000000001 -20.1Q91.5 -19.200000000000003 95.95 -18.900000000000002Q100.4 -18.6 102.7 -18.6Q104.30000000000001 -18.6 104.85000000000001 -16.3Q105.4 -14.0 105.4 -9.3Z M133.1 -21.200000000000003Q133.1 -15.9 132.0 -11.0Q130.9 -6.1000000000000005 128.9 -2.9000000000000004Q124.7 -1.7000000000000002 117.80000000000001 -0.8500000000000001Q110.9 0.0 102.7 0.0Q101.2 0.0 100.6 -2.25Q100.0 -4.5 100.0 -9.3Q100.0 -14.0 100.55000000000001 -16.3Q101.10000000000001 -18.6 102.7 -18.6Q113.4 -18.6 118.5 -19.8Q117.7 -23.200000000000003 116.55000000000001 -26.5Q115.4 -29.8 115.2 -30.5L131.2 -34.2Q133.1 -28.200000000000003 133.1 -21.200000000000003ZM126.9 -39.300000000000004Q125.0 -40.1 122.1 -42.05Q119.2 -44.0 117.8 -45.6Q116.8 -43.800000000000004 115.2 -41.900000000000006Q113.60000000000001 -40.0 112.60000000000001 -39.300000000000004Q110.60000000000001 -40.2 107.5 -42.35Q104.4 -44.5 103.1 -46.0Q103.7 -48.1 106.1 -51.6Q108.5 -55.1 110.10000000000001 -55.1Q111.7 -55.1 114.9 -52.85Q118.10000000000001 -50.6 118.8 -49.1Q120.2 -51.6 121.7 -53.35Q123.2 -55.1 124.4 -55.1Q126.0 -55.1 129.45 -52.650000000000006Q132.9 -50.2 133.2 -48.800000000000004Q133.4 -47.300000000000004 131.0 -43.900000000000006Q128.6 -40.5 126.9 -39.300000000000004Z"/></g><g transform="translate(1.91,142.11)"><path fill="currentColor" opacity=".85" d="M19.801610102604574 0.0H11.609711128650353V-31.899580110497233H1.0850197316495658V-38.7352044198895H30.326301499605364V-31.899580110497233H19.801610102604574Z M41.32234299244559 -38.7352044198895Q49.242987033487424 -38.7352044198895 53.01343060096966 -35.859902131018146Q56.7838741684519 -32.9845998421468 56.7838741684519 -27.125493291239145Q56.7838741684519 -24.46719494869771 55.780230916676054 -22.48703393843725Q54.776587664900205 -20.506872928176794 53.12193257413462 -19.123472770323595Q51.46727748336903 -17.7400726124704 49.56849295298229 -16.872056827150747L60.96120013530273 0.0H51.84703438944638L42.62436667042507 -14.864770323599052H38.23003675724433V0.0H30.038137783290107V-38.7352044198895ZM40.72558214003833 -32.00808208366219H38.23003675724433V-21.53764167324388H40.88833509978576Q44.95715909347163 -21.53764167324388 46.72031615740218 -22.893916337805837Q48.48347322133273 -24.250191002367796 48.48347322133273 -26.90848934490923Q48.48347322133273 -29.675289660615626 46.611814184237225 -30.841685872138907Q44.74015514714172 -32.00808208366219 40.72558214003833 -32.00808208366219Z M81.88517217273649 0.0H59.58801668733791V-38.7352044198895H81.88517217273649V-32.00808208366219H67.77991566129214V-23.4906771902131H80.90865441425188V-16.76355485398579H67.77991566129214V-6.781373322809786H81.88517217273649Z M118.05367143984662 0.0H107.63748201601081L90.76542518886005 -29.295532754538275H90.54842124253014Q90.6569232156951 -26.528732438831884 90.7925506821513 -23.76193212312549Q90.92817814860749 -20.9951318074191 91.03668012177245 -18.228331491712705V0.0H83.71279693313788V-38.7352044198895H94.07473537039122L110.89254121095951 -9.710926598263613H111.05529417070693Q111.00104318412446 -12.423475927387528 110.89254121095951 -15.081774269928964Q110.78403923779454 -17.7400726124704 110.67553726462958 -20.398370955011835V-38.7352044198895H118.05367143984662Z M153.679660841132 -19.747359116022096Q153.679660841132 -9.927930544593528 148.118934716428 -4.963965272296764Q142.55820859172397 0.0 132.52177607396547 0.0H121.56307678430487V-38.7352044198895H133.71529777878Q139.79140827601756 -38.7352044198895 144.26711466907204 -36.565164956590365Q148.7428210621265 -34.39512549329123 151.21124095162924 -30.190674033149165Q153.679660841132 -25.9862225730071 153.679660841132 -19.747359116022096ZM145.16225594768292 -19.530355169692186Q145.16225594768292 -25.9862225730071 142.34120464539404 -28.997152328334643Q139.52015334310516 -32.00808208366219 134.14930567143983 -32.00808208366219H129.7549757582591V-6.781373322809786H133.28128988612016Q145.16225594768292 -6.781373322809786 145.16225594768292 -19.530355169692186Z M187.66121186154018 0.0H160.58996955688352V-5.6963535911602206L170.30089615514714 -15.51578216258879Q173.23044943060097 -18.553837411207574 175.02073198782273 -20.58824940805051Q176.81101454504451 -22.622661404893446 177.6247793437817 -24.277316495659036Q178.43854414251888 -25.931971586424623 178.43854414251888 -27.83075611681136Q178.43854414251888 -30.163548539857928 177.16364595783062 -31.302819258089972Q175.8887477731424 -32.442089976322016 173.71870830984327 -32.442089976322016Q171.49441785996166 -32.442089976322016 169.378629383245 -31.41132123125493Q167.26284090652834 -30.38055248618784 164.93004848348178 -28.4817679558011L160.48146758371857 -33.74411365430149Q162.16324816777538 -35.20889029202841 164.03490720487088 -36.45666298342541Q165.9065662419664 -37.70443567482241 168.37498613146914 -38.49107498026835Q170.8434060209719 -39.27771428571428 174.3154691622505 -39.27771428571428Q178.113038223024 -39.27771428571428 180.85271304543915 -37.89431412786109Q183.5923878678543 -36.51091397000789 185.08428999887246 -34.150996053670085Q186.57619212989061 -31.791078137332278 186.57619212989061 -28.807273875295973Q186.57619212989061 -25.60646566692975 185.30129394520236 -22.948167324388315Q184.02639576051413 -20.28986898184688 181.61222685759384 -17.68582162588792Q179.19805795467357 -15.081774269928964 175.78024579997742 -11.935217048145223L170.78915503438944 -7.26963220205209V-6.8898752959747425H187.66121186154018Z M213.30501973164954 -8.029146014206788H208.63943488555643V0.0H200.6645398579321V-8.029146014206788H184.11798895027624V-13.725499605367007L201.09854775059193 -38.7352044198895H208.63943488555643V-14.376511444356746H213.30501973164954ZM200.6645398579321 -20.940880820836618Q200.6645398579321 -22.18865351223362 200.7187908445146 -23.978936069455404Q200.77304183109706 -25.769218626677187 200.8544183109708 -27.31537174427782Q200.9357947908445 -28.86152486187845 200.99004577742699 -29.349783741120753H200.77304183109706Q200.28478295185477 -28.26476400947119 199.74227308602997 -27.2339952644041Q199.1997632202052 -26.203226519337015 198.4402494080505 -25.11820678768745L191.33337016574583 -14.376511444356746H200.6645398579321Z"/></g></svg>`;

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
  return 'قبل ' + Math.round(s / 86400) + ' يوم';
}
// كود أدسنس (ca-pub) — لازم يكون في <head> كل صفحة عشان جوجل تتأكد إن الموقع بتاعنا
// ٢٥ ديسمبر: أدسنس مبقاش بيتحمّل على طول. زائر أوروبا (توقيت Europe/*) بيشوف بانر
// موافقة الأول: «موافق» بيحمّل إعلانات جوجل، «رفض» بيمنعها وبيشيل البانر. أي زائر
// تاني بيحمّل عادي. الاختيار بيتحفظ في localStorage باسم t24-consent.
const ADSENSE = `<script>(function(){
var KEY='t24-consent';var c=null;try{c=localStorage.getItem(KEY)}catch(e){}
var tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){}
var eu=/^Europe\//.test(tz);
function load(){if(window.__t24ads)return;window.__t24ads=1;var s=document.createElement('script');s.async=true;s.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8574057739280522';s.crossOrigin='anonymous';document.head.appendChild(s);}
function banner(){var st=document.createElement('style');st.textContent='#t24-consent{position:fixed;inset-inline:0;bottom:0;z-index:9999;background:#fff;border-top:2px solid #d21f1f;box-shadow:0 -6px 24px rgba(0,0,0,.12);font-family:Tajawal,system-ui,sans-serif}#t24-consent .t24c-in{max-width:820px;margin:0 auto;padding:12px 14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}#t24-consent p{margin:0;font-size:14px;line-height:1.7;color:#111;flex:1 1 320px}#t24-consent .t24c-b{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#t24-consent button{border:0;border-radius:8px;padding:8px 16px;font:inherit;font-size:14px;cursor:pointer}#t24yes{background:#d21f1f;color:#fff}#t24no{background:#eee;color:#111}#t24-consent a{font-size:13px;color:#d21f1f;text-decoration:none}';document.head.appendChild(st);var d=document.createElement('div');d.id='t24-consent';d.innerHTML='<div class="t24c-in"><p>الموقع بيستخدم كوكيز لتشغيل الصفحة، وجوجل بتستخدم كوكيز لعرض الإعلانات. تقدر تقبل أو ترفض الإعلانات المخصصة.</p><div class="t24c-b"><button id="t24yes">موافق</button><button id="t24no">رفض</button><a href="/cookies">سياسة الكوكيز</a></div></div>';document.body.appendChild(d);document.getElementById('t24yes').onclick=function(){try{localStorage.setItem(KEY,'yes')}catch(e){}d.remove();load();};document.getElementById('t24no').onclick=function(){try{localStorage.setItem(KEY,'no')}catch(e){}d.remove();};}
window.addEventListener('load',function(){if(c==='yes')return load();if(c==='no')return;if(eu)return banner();load();});
})();</script>`;

const SITE_URL = process.env.SITE_URL || 'https://trend24news.vercel.app';
function articlePath(it) { return it && /^[a-z0-9]{7}$/.test(String(it.id || '')) && String(it.art || '').trim() ? '/n/' + it.id : ''; }
function shareUrl(title, path) { return 'https://wa.me/?text=' + encodeURIComponent(title + '\n' + SITE_URL + (path || '/')); }
function clock(ts) {
  try { return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }); }
  catch { return ''; }
}

function prepare(data, cfg) {
  cfg = cfg || {};
  const sec = Object.assign({ egypt: true, matches: true, arab: true, news: true, social: true, games: true, wiki: true, world: true }, cfg.sections || {});
  const hidden = new Set(cfg.hiddenItems || []);
  const blockedSrc = new Set(cfg.blockedSources || []);
  const words = cfg.blockedWords || [];
  const hiddenPages = new Set(cfg.hiddenPages || []);
  const unpage = (it) => (it && it.id && hiddenPages.has(it.id)) ? Object.assign({}, it, { art: '' }) : it;

  const allow = (kind, title, label, related) => {
    if (hidden.has(itemKey(kind, title))) return false;
    if (isExplicit(title, words)) return false;
    if (label && blockedSrc.has(label)) return false;
    if (related && related.some((t) => isExplicit(t, words))) return false;
    return true;
  };
  const trendOk = (kind, it) => allow(kind, it.title, 'ترند ' + it.countryName, (it.news || []).map((n) => n.title));
  const rerank = (arr) => arr.map((it, i) => Object.assign({}, it, { rank: i + 1 }));

  const egypt = rerank((data.egypt || []).filter((it) => trendOk('egypt', it)).map(unpage));
  const arab = (data.arab || []).map((c) => Object.assign({}, c, {
    trends: rerank(c.trends.filter((it) => trendOk('arab', it)).map(unpage)),
  })).filter((c) => c.trends.length);
  const world = (data.world || []).map((c) => Object.assign({}, c, {
    trends: rerank(c.trends.filter((it) => trendOk('world', it)).map(unpage)),
  })).filter((c) => c.trends.length);
  // قاعدة أحمد: مفيش نشر خبر من غير تفسيره. أي خبر لسه ملخصه مش جاهز مش بيتعرض خالص
  const ready = (arr) => (arr || []).map(unpage).filter((n) => n && n.art && String(n.art).trim());
  const news = ready((data.news || []).filter((n) => allow('news', n.title, n.source)));
  const social = ready((data.social || []).filter((n) => allow('social', n.title, n.source)));
  const facebook = ready((data.facebook || []).filter((n) => allow('facebook', n.title, n.source)));
  const worldNews = ready((data.worldNews || []).filter((n) => allow('worldnews', n.title, n.source)));
  const wiki = (data.wiki || []).filter((w) => allow('wiki', w.title, 'ويكيبيديا العربية'));
  const gamesTop = ((data.games && data.games.top) || []).filter((g) => allow('game', g.title, 'ستيم'))
    .map((g, i) => Object.assign({}, g, { rank: i + 1 }));
  const gameNews = ready(((data.games && data.games.news) || []).filter((n) => allow('gamenews', n.title, n.source)));

  return {
    updatedAt: data.updatedAt, sections: sec,
    egypt, arab, world, news, social, facebook, worldNews, wiki, gamesTop, gameNews,
    // مصادر داخلية (زي فيسبوك صفحتنا) مش بتظهر في حالة المصادر غير لما يبقى فيها محتوى فعلًا
    health: (data.health || []).filter((h) => !h.internal || (h.ok && h.count > 0)),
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

// المقال المرجعي للصف: نفس المقال اللي اسم المصدر ولينكه على الصفحة، مش أي خبر من القايمة
function relEntry(it) {
  const news = (it.news || []).filter((n) => n && n.title);
  if (!news.length) return null;
  const pin = String(it.sourceUrl || '');
  if (pin) {
    const hit = news.find((n) => n.url === pin);
    if (hit) return hit;
  }
  if (it.anchor && it.anchor.url) {
    const hit = news.find((n) => n.url === it.anchor.url);
    if (hit) return hit;
  }
  return news[0];
}

function trendHook(it) {
  const c = it.countryName || 'مصر';
  const rel = relEntry(it);
  if (it.art) {
    const s = firstSentence(it.art);
    if (s) return s;
  }
  if (it.rank === 1) return pick(['بيتصدر البحث في ' + c + ' دلوقت', 'الكلمة الأولى في البحث في ' + c, 'كل ' + c + ' بتدور عليها دلوقت'], it.title);
  if (it.rank <= 3) return pick(['من أول ٣ كلمات الناس بتدور عليها في ' + c, 'واحدة من أول ٣ ترندات في ' + c, 'دخلت قايمة أهم ٣ في ' + c], it.title);
  if (rel && rel.title) return 'الناس بتدور عليه بعد خبر: ' + clip(rel.title, 74);
  return pick(['واحد من أهم ترندات ' + c, 'من الترندات اللي بتزيد في ' + c, 'الناس في ' + c + ' بتدور عليه كتير'], it.title);
}

function newsHook(n) {
  const t = (n.title || '') + ' ' + (n.summary || '');
  let lead;
  if (/[?؟]/.test(n.title || '')) lead = pick(['السؤال اللي في الخبر:', 'الناس بتسأل:', 'الخبر بيرد على سؤال:'], t);
  else if (/(جنيه|دولار|سعر|أسعار|غلاء|زيادة|مرتب|معاش|بورصة|اقتصاد|استثمار)/.test(t)) lead = pick(['الفلوس في الخبر ده:', 'أسعار وأرقام:', 'الخبر الاقتصادي:'], t);
  else if (/(مباراة|منتخب|الأهلي|الزمالك|الدوري|هدف|لاعب|كأس|ملعب)/.test(t)) lead = pick(['الماتش:', 'الكورة:', 'نتيجة وملعب:'], t);
  else if (/(وفاة|توفي|مقتل|جنازة|حادث|ضحايا|إصابات|انفجار)/.test(t)) lead = pick(['خبر محتاج وقفة:', 'باختصار:', 'الخبر كامل:'], t);
  else if (/(ذكاء اصطناعي|هاتف|تطبيق|أبل|آيفون|جوجل|سامسونج|إنترنت|تحديث|واتساب)/.test(t)) lead = pick(['الجديد في التكنولوجيا:', 'تحديث مهم:', 'الخبر التقني:'], t);
  else if (/[\d٠-٩]/.test(t)) lead = pick(['فيه أرقام في الخبر:', 'الأرقام:', 'الخبر بالأرقام:'], t);
  else lead = pick(['اللي في الخبر:', 'باختصار:', 'الحكاية:'], t);
  const body = clip(n.summary || '', 112);
  if (!body) return '';
  return lead + ' ' + body;
}

function trendCard(it, big) {
  const img = it.image || images.fallbackArt(it.title);
  const rel = relEntry(it);
  // الترند اللي ليه صفحة عندنا بيفتح على الشرح الكامل، وغيره بيروح للمصدر بره
  const path = articlePath(it);
  const href = path || it.url;
  const ext = path ? '' : ' target="_blank" rel="noopener"';
  if (big) {
    return `<a class="lcard" href="${esc(href)}"${ext}>
      <span class="rankchip">${it.rank}</span>
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg"></div>'}
      <div class="lbody">
        <h3>${esc(it.title)}</h3>
        <p class="hook">${esc(trendHook(it))}</p>
        ${rel ? `<p class="rel"><span class="relsrc">${esc(rel.source || 'خبر')}</span> ${esc(clip(rel.title, 70))}</p>` : ''}
        <div class="lmeta"><span class="heat">${esc(it.trafficLabel || 'ترند')} بحث</span>
          <span class="wa" role="button" tabindex="0" data-share="${esc(shareUrl(it.title, path))}">شير</span></div>
      </div>
    </a>`;
  }
  return `<a class="scard" href="${esc(href)}"${ext}>
    <img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">
    <div class="sbody"><h4>${esc(it.title)}</h4>
      <p class="hook">${esc(clip(trendHook(it), 96))}</p>
      <div class="lmeta"><span class="rankmini">#${it.rank}</span><span class="heat">${esc(it.trafficLabel || '')}</span>
        <span class="wa sm" role="button" tabindex="0" data-share="${esc(shareUrl(it.title, path))}">شير</span></div></div>
  </a>`;
}

function trendRow(it) {
  const img = it.image || images.fallbackArt(it.title);
  const path = articlePath(it);
  const href = path || it.url;
  const ext = path ? '' : ' target="_blank" rel="noopener"';
  return `<li class="trow">
    <img class="thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">
    <div class="nbody">
      <a class="nt" href="${esc(href)}"${ext}><span class="trank">${it.rank}</span> ${esc(it.title)}</a>
      <p class="nhook">${esc(clip(trendHook(it), 96))}</p>
      <span class="nmeta"><span class="badge">${esc(it.trafficLabel || 'ترند')} بحث</span>
        <span class="wa sm" role="button" tabindex="0" data-share="${esc(shareUrl(it.title, path))}">شير</span></span>
    </div>
  </li>`;
}

function newsItem(n) {
  // ٣١ ديسمبر: مفيش صورة = بديل محلي (SVG بلون ونص من العنوان) بدل المربع الفاضي.
  // مفيش أي تنزيل: الصورة بتتولد في الصفحة نفسها.
  const thumb = n.image || images.fallbackArt(n.title);
  return `<li class="nrow">
    <img class="thumb" src="${esc(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">
    <div class="nbody">
      <a class="nt" href="${n.id && n.art ? '/n/' + n.id : esc(n.url)}"${n.id && n.art ? '' : ' target="_blank" rel="noopener"'}>${esc(n.title)}</a>
      ${(newsHook(n) || firstSentence(n.art)) ? `<p class="nhook">${esc(newsHook(n) || firstSentence(n.art))}</p>` : ''}
      <span class="nmeta"><span class="badge">${esc(n.source)}</span>${n.publishedAt ? '<span class="tm">' + ago(n.publishedAt) + '</span>' : ''}</span>
    </div>
  </li>`;
}

function firstSentence(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const m = s.match(/^.+?[.!؟?](?=\s|$)/);
  return (m ? m[0] : s).trim();
}

function socialItem(n) {
  const newsTitle = n.news && n.news[0] ? n.news[0].title : '';
  const line = firstSentence(n.art) || firstSentence(n.summary) || newsTitle || firstSentence(n.template);
  const img = n.image || images.fallbackArt(n.title);
  const sub = clip(line, 100);
  return `<li class="trow">
    <img class="thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">
    <div class="nbody">
      <a class="nt" href="${n.id && n.art ? '/n/' + n.id : esc(n.url)}"${n.id && n.art ? '' : ' target="_blank" rel="noopener"'}><span class="trank">${n.rank}</span> ${esc(n.title)}</a>
      <p class="nhook">${esc(sub)}</p>
      <span class="nmeta"><span class="badge">إكس</span>${n.tweetsLabel ? '<span class="tm">' + esc(n.tweetsLabel) + ' تغريدة</span>' : ''}<a class="tm" href="${esc(n.url)}" target="_blank" rel="noopener">شوف على إكس</a></span>
    </div>
  </li>`;
}

function fbItem(n) {
  const img = n.image || images.fallbackArt(n.title);
  const line = firstSentence(n.summary) || firstSentence(n.template) || n.title;
  return `<li class="trow">
    <img class="thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">
    <div class="nbody">
      <a class="nt" href="${n.id && n.art ? '/n/' + n.id : esc(n.url)}"${n.id && n.art ? '' : ' target="_blank" rel="noopener"'}>${esc(n.title)}</a>
      <p class="nhook">${esc(clip(line, 100))}</p>
      <span class="nmeta"><span class="badge">فيسبوك</span>${n.engagementLabel ? '<span class="tm">' + esc(n.engagementLabel) + '</span>' : ''}<a class="tm" href="${esc(n.url)}" target="_blank" rel="noopener">شوف البوست</a></span>
    </div>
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
  const h = m.score && m.score.h != null ? String(m.score.h) : '';
  const a = m.score && m.score.a != null ? String(m.score.a) : '';
  const watch = m.watch
    ? `<a class="mwatch" href="${esc(encodeURI(m.watch))}" target="_blank" rel="noopener">beIN</a>`
    : '<span class="mnowatch">—</span>';
  return `<li class="mrow" data-mid="${esc(m.id)}" data-status="${esc(m.status)}">
    <span class="mside"><b class="mtime">${esc(m.kickoff)}</b><em class="mstateline">${stateBadge(m)}${watch}</em></span>
    <span class="mteams">
      <span class="mteam">${m.homeId ? `<img src="${esc(LOGO('Competitors', m.homeId))}" alt="" loading="lazy" width="18" height="18">` : ''}<span class="mname">${esc(m.home)}</span></span>
      <span class="mteam">${m.awayId ? `<img src="${esc(LOGO('Competitors', m.awayId))}" alt="" loading="lazy" width="18" height="18">` : ''}<span class="mname">${esc(m.away)}</span></span>
    </span>
    <span class="mscore"><b data-role="scoreh">${esc(h)}</b><b data-role="scorea">${esc(a)}</b></span>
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
  const day = (fx.days || [])[0] || { matches: [], date: '', label: 'المباريات' };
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
:root{--bg:#ffffff;--bg2:#f2f4f7;--card:#ffffff;--line:#e4e7ec;--txt:#12161c;--dim:#5f6b7a;--hot:#e11d2e;--hot2:#f97316;--radius:14px}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--txt);font-family:"Segoe UI",Tahoma,"Noto Sans Arabic","Helvetica Neue",system-ui,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased;overflow-x:hidden}
h1,h2,h3,h4,.sec-t{font-family:"Tajawal","Segoe UI",Tahoma,"Noto Sans Arabic",sans-serif}
a{color:inherit;text-decoration:none}
img{max-width:100%}
.wrap{max-width:1120px;margin:0 auto;padding:0 14px}

/* ---- top strip ---- */
.topbar{background:#12161c;color:#fff;font-size:12.5px}
.topbar .wrap{display:flex;align-items:center;gap:10px;height:38px}
.tb-date{opacity:.75;white-space:nowrap;font-size:12px}
.tb-badge{background:var(--hot);color:#fff;font-weight:800;border-radius:6px;padding:2px 8px;font-size:11px;white-space:nowrap}
.tb-ticker{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;opacity:.92}
.tb-nav{display:flex;gap:5px}
.tb-nav button{background:rgba(255,255,255,.14);border:0;color:#fff;border-radius:6px;width:22px;height:22px;cursor:pointer;font-size:13px;line-height:1}

/* ---- brand ---- */
.brandbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0 12px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:11px}
.brand-logo{display:block;color:#12161c}
.brand-logo svg{display:block;height:48px;width:auto}

.brand-tag{font-size:12.5px;color:var(--dim);max-width:420px}
.live{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dim);white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%;background:#0f9d58;display:inline-block}

/* ---- nav ---- */
.mainnav{border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:#fff;position:sticky;top:0;z-index:30}
.mainnav .wrap{display:flex;align-items:center;gap:6px;height:48px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;-webkit-overflow-scrolling:touch;scroll-snap-type:x proximity;overscroll-behavior-x:contain;scroll-padding-inline:14px;-webkit-mask-image:linear-gradient(to left,#000 0,#000 calc(100% - 22px),transparent 100%);mask-image:linear-gradient(to left,#000 0,#000 calc(100% - 22px),transparent 100%)}
.mainnav .wrap::-webkit-scrollbar{display:none}
.mainnav a{flex:0 0 auto;scroll-snap-align:start;font-size:13.5px;font-weight:700;color:var(--dim);padding:6px 13px;border-radius:999px;white-space:nowrap}
.mainnav a.on{background:var(--hot);color:#fff}
.mainnav .msrch{flex:0 0 auto;margin-inline-start:auto}
.msrch{margin-inline-start:auto;display:flex;align-items:center;gap:6px;padding-inline-start:8px}
.msrch input{border:1px solid var(--line);border-radius:999px;padding:6px 13px;font-family:inherit;font-size:13px;width:170px;outline:none}
.msrch input:focus{border-color:var(--hot)}

/* ---- layout ---- */
.layout{display:grid;grid-template-columns:1fr 316px;gap:22px;padding:18px 14px 40px;align-items:start}
@media(max-width:900px){.layout{grid-template-columns:1fr;padding-top:12px}}
@media(max-width:420px){.mainnav .wrap{gap:5px}.mainnav a{font-size:12.5px;padding:6px 11px}.mainnav .msrch input{width:118px}}
.maincol{min-width:0}
.sidecol{min-width:0}

/* ---- section ---- */
.sec{margin-bottom:26px}
.sec-t{display:flex;align-items:center;gap:8px;font-size:19px;font-weight:800;margin:0 0 12px}
.sec-t::before{content:"";width:5px;height:20px;border-radius:3px;background:var(--hot);flex:0 0 auto}
.sec-t em{font-style:normal;font-size:12px;color:var(--dim);font-weight:600;margin-inline-start:auto}
.sub{font-size:12.5px;color:var(--dim);margin:-6px 0 12px;line-height:1.6}
.tz{color:var(--hot);font-weight:800}

/* ---- lead + small cards ---- */
.lead{display:grid;grid-template-columns:1.35fr 1fr;gap:12px;margin-bottom:12px}
@media(max-width:700px){.lead{grid-template-columns:1fr}}
.lcard{position:relative;display:block;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;background:var(--card)}
.lcard img{display:block;width:100%;height:240px;object-fit:cover;background:var(--bg2)}
.lcard .lbody{padding:12px 14px 14px}
.lcard h3{margin:0 0 6px;font-size:17.5px;line-height:1.4;font-weight:800}
.hook{font-size:12.5px;color:var(--dim);margin:0 0 8px;line-height:1.6}
.rel{font-size:12px;color:var(--dim);margin:0 0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.relsrc{color:var(--hot);font-weight:700}
.lmeta{display:flex;align-items:center;gap:10px;font-size:11.5px;color:var(--dim);flex-wrap:wrap}
.heat{font-weight:700;color:var(--hot)}
.wa{border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:11px;font-weight:700;cursor:pointer;color:var(--dim);white-space:nowrap}
.wa:hover{border-color:var(--hot);color:var(--hot)}
.wa.sm{font-size:10.5px;padding:0 7px;flex:0 0 auto}
.rankchip{position:absolute;inset-inline-start:10px;top:10px;background:var(--hot);color:#fff;font-weight:800;font-size:12px;border-radius:8px;padding:2px 9px}
.noimg{height:240px;background:linear-gradient(135deg,#eef1f5,#f7f8fa)}
.scards{display:grid;grid-template-columns:1fr;grid-auto-rows:1fr;gap:12px}
@media(max-width:700px){.scards{grid-template-columns:1fr}.scard img{width:104px;min-height:84px}.scard h4{font-size:16px;line-height:1.5}.scard .hook{font-size:13.5px}#sec-social .nt{font-size:15px}#sec-social .nhook{font-size:13px}}
.scard{display:flex;gap:10px;border:1px solid var(--line);border-radius:12px;padding:8px;background:var(--card);min-width:0;align-items:stretch}
.scard img{width:96px;height:100%;min-height:66px;object-fit:cover;border-radius:9px;flex:0 0 auto;background:var(--bg2)}
.noimg.sm{width:96px;min-height:66px;border-radius:9px;flex:0 0 auto;background:linear-gradient(135deg,#eef1f5,#f7f8fa)}
.sbody{min-width:0;flex:1;display:flex;flex-direction:column;justify-content:center;gap:3px}
.scard h4{margin:0 0 4px;font-size:13.5px;line-height:1.45;font-weight:700;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rankmini{color:var(--hot);font-weight:800}

/* ---- lists ---- */
.list{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);overflow:hidden}
.row{display:flex;align-items:center;gap:10px;padding:9px 12px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}
.row .n{flex:0 0 22px;text-align:center;font-weight:800;color:var(--hot);font-size:12.5px}
.row a.t{flex:1;font-size:13.5px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row .m{flex:0 0 auto;font-size:11px;color:var(--dim)}
.nrow{display:flex;gap:10px;padding:10px 12px;border-top:1px solid var(--line);align-items:flex-start}
.nrow:first-child{border-top:0}
.trow{display:flex;gap:10px;padding:11px 12px;border-top:1px solid var(--line);align-items:flex-start}
.trow:first-child{border-top:0}
.trow .thumb{width:84px;height:64px}
.trow .nt{font-size:14.5px;line-height:1.5}
.trow .nhook{font-size:12.5px;-webkit-line-clamp:2}
.trank{display:inline-block;min-width:19px;height:19px;line-height:19px;text-align:center;border-radius:6px;background:var(--hot);color:#fff;font-size:11.5px;font-weight:800;margin-inline-end:4px;vertical-align:1px}
@media(max-width:700px){.trow .thumb{width:92px;height:70px}.trow .nt{font-size:15.5px}.trow .nhook{font-size:13.5px}}
.thumb{width:74px;height:54px;object-fit:cover;border-radius:9px;flex:0 0 auto;background:var(--bg2);background-size:cover;background-position:center;background-repeat:no-repeat}
.thumb.empty{display:block;background:linear-gradient(135deg,#eef1f5,#f7f8fa)}
.nbody{min-width:0;flex:1}
.nt{display:block;font-size:13.5px;font-weight:700;line-height:1.5}
.nhook{font-size:12px;color:var(--dim);margin:3px 0 4px;line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.nmeta{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dim)}
.badge{background:var(--bg2);border-radius:6px;padding:1px 7px;font-weight:700}

/* ---- chips ---- */
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.chip{font-family:inherit;font-size:12.5px;font-weight:700;padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--dim);cursor:pointer}
.chip.on{background:var(--txt);border-color:var(--txt);color:#fff}
.cblock{margin-bottom:12px}
.cblock h3{font-size:14px;margin:0 0 8px;display:flex;align-items:center;gap:8px}
.cblock h3 em{font-style:normal;font-size:11px;color:var(--dim);font-weight:600}

/* ---- games / wiki ---- */
.games{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.gitem{display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:8px;background:var(--card)}
.gitem img{width:40px;height:54px;object-fit:cover;border-radius:7px;flex:0 0 auto}
.gt{font-size:12.5px;font-weight:700;line-height:1.35;min-width:0}
.gv{display:block;font-size:11px;color:var(--dim);font-weight:600}
.gv b{color:var(--hot)}
.wiki{display:grid;grid-template-columns:1fr;gap:8px}
.witem{display:flex;gap:9px;align-items:center;border:1px solid var(--line);border-radius:11px;padding:7px 9px;background:var(--card)}
.witem img{width:42px;height:42px;object-fit:cover;border-radius:8px;flex:0 0 auto;background:var(--bg2)}
.wt{font-size:12.5px;font-weight:700;line-height:1.4;min-width:0}
.wv{font-size:11px;color:var(--dim);font-weight:600}

/* ---- sidebar ---- */
.wcard{border:1px solid var(--line);border-radius:var(--radius);background:var(--card);margin-bottom:14px;overflow:hidden}
.wt2{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:800;padding:11px 13px;border-bottom:1px solid var(--line);background:var(--bg2)}
.wt2::before{content:"";width:4px;height:16px;border-radius:3px;background:var(--hot)}
.wbody{padding:10px 12px}
.srow{display:flex;align-items:center;gap:8px;padding:7px 0;border-top:1px solid var(--line);font-size:12.5px}
.srow:first-child{border-top:0}
.srow b{color:var(--hot);font-weight:800;min-width:18px}
.srow span.nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.srow span.v{color:var(--dim);font-size:11px}
.health{display:flex;flex-wrap:wrap;gap:6px;font-size:11px}
.health span{border:1px solid var(--line);border-radius:7px;padding:2px 7px;color:var(--dim)}
.health span.bad{color:#b42318;border-color:#f3c6c2}

/* ---- matches ---- */
.mtop{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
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
.mcardhead{display:flex;align-items:center;gap:8px;background:#12161c;color:#fff;padding:8px 12px;font-weight:800;font-size:14px}
.mcardhead img{width:22px;height:22px;border-radius:50%;background:#fff}
.mlist{list-style:none;margin:0;padding:0}
.mrow{display:flex;align-items:center;gap:8px;padding:7px 10px;border-top:1px solid var(--line)}
.mrow:first-child{border-top:0}
.mside{order:3;flex:0 0 66px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;white-space:nowrap}
.mwatch{font-size:10px;font-weight:800;color:var(--hot);border:1px solid var(--line);border-radius:999px;padding:1px 6px;text-decoration:none;white-space:nowrap}
.mnowatch{color:#c9d1da;font-size:10px}
.mstateline{display:flex;align-items:center;gap:3px;font-style:normal;white-space:nowrap}
.mbadge{font-size:9.5px;border:1px solid var(--line);border-radius:6px;padding:0 4px;color:var(--dim);white-space:nowrap;line-height:1.6}
.mbadge.live{background:var(--hot);border-color:var(--hot);color:#fff;font-weight:800}
.mbadge.done{background:var(--bg2);color:var(--txt)}
.mtime{font-size:10.5px;color:var(--txt);font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.mteams{order:1;flex:1 1 auto;display:flex;flex-direction:column;gap:2px;min-width:0}
.mteam{display:flex;align-items:center;gap:5px;height:20px;min-width:0;font-size:12.5px;font-weight:700;line-height:20px}
.mteam img{width:18px;height:18px;object-fit:contain;flex:0 0 auto}
.mname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mscore{order:2;flex:0 0 auto;display:flex;flex-direction:column;gap:2px;min-width:20px;text-align:center}
.mscore b{height:20px;line-height:20px;font-size:12.5px;font-weight:800;font-variant-numeric:tabular-nums;color:var(--txt)}
#sec-matches.liveonly .mrow:not([data-status="live"]){display:none}
#sec-matches.liveonly .mcard:not(:has(.mrow[data-status="live"])){display:none}
.mempty{border:1px dashed var(--line);border-radius:var(--radius);padding:16px;color:var(--dim);background:var(--card)}
@media(max-width:400px){.mrow{gap:6px;padding:6px 8px}.mside{flex:0 0 56px}.mteam{font-size:12px}}

/* matches heading + misc */
#sec-matches .mtop h2{display:flex;align-items:center;gap:8px;font-size:19px;font-weight:800;margin:0}
#sec-matches .mtop h2::before{content:"";width:5px;height:20px;border-radius:3px;background:var(--hot)}
.calico{color:var(--dim)}
.cname{font-size:14px}
.mcardhead img{object-fit:contain}
body.density-compact .grid{gap:8px}
body.density-compact .card .thumb{height:104px}
body.density-compact .cbody{padding:9px 11px 11px;gap:5px}
body.density-compact .mrow{padding:8px 10px}
body.density-wide .grid{gap:18px}
body.density-wide .card .thumb{height:170px}
body.density-wide .cbody{padding:16px 18px 18px;gap:9px}

/* ---- footer ---- */
footer{border-top:1px solid var(--line);background:var(--bg2);margin-top:10px}
footer .wrap{padding:22px 14px 30px}
.fgrid{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:18px;margin-bottom:16px}
@media(max-width:800px){.fgrid{grid-template-columns:1fr}}
.fgrid h4{margin:0 0 8px;font-size:13.5px;font-weight:800}
.fgrid a{display:block;font-size:12.5px;color:var(--dim);padding:2px 0}
.fabout{font-size:12.5px;color:var(--dim);line-height:1.7}
.fline{font-size:12px;color:var(--dim);padding-top:12px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.fname{font-size:12px;color:var(--dim);line-height:1.7;margin-top:10px}
.keyrow{margin-top:12px;text-align:center}
.keylink{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;border:1px solid var(--line);color:var(--dim);background:var(--card)}
`;

function renderPage(data, cfg) {
  const d = prepare(data, cfg);
  const top = d.egypt.slice(0, 3);
  const rest = d.egypt.slice(3);
  const lead = top[0];
  const secondary = top.slice(1);
  const updated = clock(d.updatedAt);
  const s = d.sections;
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const today = new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' });

  const navItems = [
    ['#egypt', 'ترند مصر', s.egypt],
    ['#matches', 'مباريات اليوم', s.matches],
    ['#news', 'أخبار', s.news],
    ['#social', 'ترند السوشيال', s.social && (d.social.length || d.facebook.length)],
    ['#games', 'الألعاب', s.games],
    ['#wiki', 'الأكثر قراءة', s.wiki],
    ['#world', 'ترند الأجانب', s.world],
    ['#arab', 'الخليج العربي', s.arab],
  ].filter((x) => x[2]);

  const ticker = d.news.slice(0, 6).map((n) => n.title);
  const liveNow = ((d.fixtures.days || [])[0] || { matches: [] }).matches.filter((m) => m.status === 'live');
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: 'ترند مصر دلوقت',
    itemListElement: (s.egypt ? top : []).filter(articlePath).map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.title, url: SITE + articlePath(t) })),
  };
  const ogImg = SITE + '/og.jpg';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>ترند ٢٤ | Trend 24 — ترند مصر والخليج والعالم لحظة بلحظة</title>
<meta name="description" content="ترند ٢٤ — ترند مصر الأول، وبعده ترند الخليج والعالم العربي، وأخبار الساعة، ونتايج الماتشات، والأكثر قراءة، ثم ترند الأجانب. بيتجمع أوتوماتيك كل شوية.">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<meta name="google-site-verification" content="5ghWhs7B9iRHkwOiJdjdFO1eC7kbwzvZ-7CM693ANTc" />
<link rel="canonical" href="${SITE}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/">
<meta property="og:title" content="ترند ٢٤ | Trend 24 — ترند مصر دلوقت">
<meta property="og:description" content="أكتر الكلمات بحثًا في مصر والخليج والعالم العربي، ونتايج مباريات اليوم، والأكثر قراءة — بتتحدث أوتوماتيك.">
<meta property="og:image" content="${ogImg}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="ترند ٢٤ | Trend 24">
<meta name="twitter:description" content="ترند مصر والخليج والعالم، ونتايج الماتشات، بيتحدث أوتوماتيك.">
<meta name="twitter:image" content="${ogImg}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style><style>${designCss(cfg)}</style>
</head>
<body class="density-${esc(((cfg && cfg.design) || {}).density || 'normal')}" data-updated="${d.updatedAt}">
<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4d4f"/><stop offset="1" stop-color="#ff9f43"/></linearGradient></defs></svg>

<div class="topbar"><div class="wrap">
  <span class="tb-badge">آخر الأخبار</span>
  <span class="tb-ticker" id="ticker">${esc(ticker[0] || 'ترند ٢٤ — اللي الناس بتتكلم عنه دلوقت')}</span>
  <span class="tb-nav"><button type="button" id="tkprev" aria-label="السابق">›</button><button type="button" id="tknext" aria-label="التالي">‹</button></span>
  <span class="tb-date">${esc(today)}</span>
</div></div>

<header class="brandbar wrap">
  <a class="brand" href="/" aria-label="ترند ٢٤ — Trend 24">
    <span class="brand-logo">${BRAND_SVG}</span>
  </a>
  <span class="brand-tag">ترند مصر، والخليج والعالم العربي، ونتايج مباريات اليوم، وأول ٢٠ لعبة على ستيم — بيتحدث لوحده طول اليوم.</span>
  <span class="live"><span class="dot"></span>آخر تحديث ${esc(updated)}</span>
</header>

<nav class="mainnav"><div class="wrap">
  ${navItems.map((x, i) => `<a href="${x[0]}"${i === 0 ? ' class="on"' : ''}>${esc(x[1])}</a>`).join('')}
  <span class="msrch"><input type="search" id="q" placeholder="دوّر على ترند…" aria-label="بحث"></span>
</div></nav>

<div class="wrap layout">
  <div class="maincol" id="live">

  ${s.egypt && top.length ? `<section class="sec" id="sec-egypt">
    <h1 class="sec-t" id="egypt">ترند <span style="color:var(--hot)">مصر</span> دلوقت <em>${d.egypt.length} كلمة</em></h1>
    <p class="sub">أكتر الكلمات بحثًا على جوجل في مصر آخر ٢٤ ساعة — ${cfg && cfg.live ? 'الصفحة بتجيب الترند الجديد أول ما تفتحها.' : 'الموقع بيجمع لوحده وبيتحدث كل ١٠ دقايق.'}</p>
    <div class="lead">
      ${trendCard(lead, true)}
      <div class="scards">${secondary.map((t) => trendCard(t, false)).join('')}</div>
    </div>
    ${rest.length ? `<ul class="list">${rest.map(trendRow).join('')}</ul>` : ''}
  </section>` : ''}

  ${s.social && (d.social.length || d.facebook.length) ? `<section class="sec" id="sec-social">
    <h2 class="sec-t" id="social">ترند <span style="color:var(--hot)">السوشيال</span> في مصر <em>${d.facebook.length ? 'إكس وفيسبوك' : 'إكس'}</em></h2>
    <p class="sub">${d.facebook.length
      ? 'الكلام اللي الناس بتتكلم عنه على إكس (تويتر) في مصر، وأكتر بوستات صفحتنا تفاعل على فيسبوك — بيتحدث مع كل تحديث للصفحة.'
      : 'الكلام اللي الناس بتتكلم عنه على إكس (تويتر) في مصر دلوقت — بيتحدث مع كل تحديث للصفحة.'}</p>
    ${d.social.length ? `<h3 style="font-size:15px;margin:14px 0 6px;color:var(--dim)">إكس (تويتر) في مصر</h3>
    <ul class="list">${d.social.slice(0, 10).map(socialItem).join('')}</ul>` : ''}
    ${d.facebook.length ? `<h3 style="font-size:15px;margin:16px 0 6px;color:var(--dim)">فيسبوك — أكتر بوستات صفحتنا تفاعل</h3>
    <ul class="list">${d.facebook.map(fbItem).join('')}</ul>` : ''}
  </section>` : ''}

  ${s.matches ? matchesSection(d.fixtures) : ''}

  ${s.arab ? `<section class="sec" id="sec-arab">
    <h2 class="sec-t" id="arab">ترند الخليج العربي <em>${d.arab.length} دولة</em></h2>
    <div class="chips" id="chips">
      ${d.arab.map((c, i) => `<button class="chip${i === 0 ? ' on' : ''}" data-code="${c.code}">${esc(c.name)}</button>`).join('')}
      <button class="chip" data-code="all">كل الدول</button>
    </div>
    ${d.arab.map((c, i) => `
    <div class="cblock" data-code="${c.code}"${i === 0 ? '' : ' hidden'}>
      <h3>${esc(c.name)} <em>${c.trends.length} ترند</em></h3>
      <ul class="list">${c.trends.slice(0, 6).map(trendRow).join('')}</ul>
    </div>`).join('')}
  </section>` : ''}

  ${s.news ? `<section class="sec" id="sec-news">
    <h2 class="sec-t" id="news">أخبار دلوقت <em>${d.news.length} خبر</em></h2>
    ${d.news.length ? `<ul class="list">${d.news.slice(0, 14).map(newsItem).join('')}</ul>` : '<p class="sub">الأخبار بتتحدث دلوقت…</p>'}
  </section>` : ''}

  ${s.games ? `<section class="sec" id="sec-games">
    <h2 class="sec-t" id="games">الألعاب <em>ستيم</em></h2>
    <p class="sub">الألعاب اللي الناس بتلعبها دلوقت على ستيم، وآخر أخبار الجيمنج.</p>
    ${d.gamesTop.length ? `<div class="games">${d.gamesTop.map((g) => `
      <a class="gitem" href="${esc(g.url)}" target="_blank" rel="noopener">
        ${g.image ? `<img src="${esc(g.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <span class="gt">${esc(g.title)}<span class="gv"><b>${short(g.players)}</b> بيلعبوها دلوقت</span></span>
      </a>`).join('')}</div>` : ''}
    ${d.gameNews.length ? `<ul class="list" style="margin-top:12px">${d.gameNews.slice(0, 8).map(newsItem).join('')}</ul>` : ''}
  </section>` : ''}

  ${s.world ? `<section class="sec" id="sec-world">
    <h2 class="sec-t" id="world">بعد كده: ترند الأجانب <em>Google Trends</em></h2>
    ${d.world.map((c) => `<div class="cblock">
      <h3>${esc(c.name)} <em>${c.trends.length} ترند</em></h3>
      <ul class="list">${c.trends.slice(0, 6).map(trendRow).join('')}</ul>
    </div>`).join('')}
    ${d.worldNews.length ? `<ul class="list">${d.worldNews.slice(0, 6).map(newsItem).join('')}</ul>` : ''}
  </section>` : ''}
  </div>

  <aside class="sidecol">
    ${liveNow.length ? `<div class="wcard">
      <div class="wt2">مباشر دلوقت</div>
      <div class="wbody">${liveNow.slice(0, 6).map((m) => `<div class="srow"><b>●</b><span class="nm">${esc(m.home)} × ${esc(m.away)}</span><span class="v">${m.score && m.score.h != null ? m.score.h + '-' + m.score.a : ''} ${esc(m.kickoff)}</span></div>`).join('')}</div>
    </div>` : ''}
    ${s.wiki ? `<div class="wcard" id="wiki">
      <div class="wt2">الأكثر قراءة على ويكيبيديا</div>
      <div class="wbody"><div class="wiki">${d.wiki.slice(0, 8).map((w) => `
        <a class="witem" href="${esc(w.url)}" target="_blank" rel="noopener">
          <img src="${esc(w.image || images.fallbackArt(w.title))}" alt="" loading="lazy" referrerpolicy="no-referrer">
          <span class="wt">${esc(w.title)}<span class="wv">${short(w.views)} قراءة</span></span>
        </a>`).join('')}</div></div>
    </div>` : ''}
    ${d.health.length ? `<div class="wcard">
      <div class="wt2">حالة المصادر</div>
      <div class="wbody"><div class="health">${d.health.map((h) => `<span class="${h.ok ? '' : 'bad'}">${esc(h.name)} ${h.ok ? h.count : 'متعطل'}</span>`).join('')}</div></div>
    </div>` : ''}
  </aside>
</div>

<footer><div class="wrap">
  <div class="fgrid">
    <div>
      <h4>ترند ٢٤ | Trend 24</h4>
      <p class="fabout">بيجمع الترند من جوجل ترند (مصر والخليج والعالم العربي والعالم)، وأخبار الجزيرة وBBC عربي وCNN عربي وجوجل نيوز واليوم السابع، ونتايج الماتشات من 365Scores، وستيم وويكيبيديا العربية — كله في صفحة واحدة وبيتحدث لوحده.</p>
    </div>
    <div><h4>الأقسام</h4>${navItems.map((x) => `<a href="${x[0]}">${esc(x[1])}</a>`).join('')}</div>
    <div><h4>الموقع</h4><a href="/sitemap.xml">خريطة الموقع</a><a href="/api/feed">البيانات (JSON)</a><a href="/health">حالة الخدمة</a></div>
  </div>
  <div class="fline"><span>آخر تحديث ${esc(updated)} بتوقيت القاهرة · ${cfg && cfg.live ? 'بتتحدث لوحدها أول ما تفتح الصفحة' : 'بيتحدث لوحده كل ١٠ دقايق'}</span><span>© ${new Date().getFullYear()} ترند ٢٤ · <a href="/about">عن الموقع</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/contact">اتصل بنا</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/cookies">سياسة الكوكيز</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
  ${cfg && cfg.live ? '' : `<div class="keyrow"><a class="keylink" href="/admin" aria-label="لوحة التحكم" title="لوحة التحكم"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3m-3 0h3v3"/></svg></a></div>`}
</div></footer>

<script>
(function(){
  // تيكر الأخبار
  var items=${JSON.stringify(ticker)};
  var i=0, tk=document.getElementById('ticker');
  function show(n){ if(!tk||!items.length) return; i=(n+items.length)%items.length; tk.textContent=items[i]; }
  var p=document.getElementById('tkprev'), nx=document.getElementById('tknext');
  if(p) p.addEventListener('click',function(){show(i-1)});
  if(nx) nx.addEventListener('click',function(){show(i+1)});
  if(items.length>1) setInterval(function(){ if(!document.hidden) show(i+1); },6000);

  // بحث سريع في الترندات
  var q=document.getElementById('q');
  if(q) q.addEventListener('input',function(){
    var v=q.value.trim();
    [].forEach.call(document.querySelectorAll('.row, .scard, .lcard'),function(el){
      if(!v){ el.hidden=false; return; }
      el.hidden = el.textContent.indexOf(v)===-1;
    });
  });

  // زرار الشير: بيفتح واتساب على لينك الموقع نفسه
  document.addEventListener('click',function(e){
    var b=e.target.closest('[data-share]'); if(!b) return;
    e.preventDefault(); e.stopPropagation();
    window.open(b.dataset.share,'_blank','noopener');
  });

  // تبويبات الدول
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

  (function(){
    var box=document.getElementById('dchips'); if(!box) return;
    var on=box.querySelector('.dchip.on'); if(!on) return;
    box.scrollLeft = on.offsetLeft - (box.clientWidth/2) + (on.clientWidth/2);
  })();

  // التبويب النشط: الأحمر بيمشي مع القسم المفتوح، وصح من أول تحميل لو الصفحة فتحت على #قسم
  (function(){
    var nav=document.querySelector('.mainnav'); if(!nav) return;
    var links=[].slice.call(nav.querySelectorAll('a[href^="#"]')); if(!links.length) return;
    var ids=links.map(function(l){ return l.getAttribute('href').slice(1); });
    function mark(i){ links.forEach(function(l,j){ l.classList.toggle('on', j===i); }); }
    function byHash(){ var h=(location.hash||'').replace('#',''); var i=ids.indexOf(h); return i>-1?i:null; }
    function goTo(i){
      var el=document.getElementById(ids[i]); if(!el) return;
      var off=nav.getBoundingClientRect().height+6;
      var y=el.getBoundingClientRect().top+(window.scrollY||window.pageYOffset||0)-off;
      window.scrollTo({top:y<0?0:y,behavior:'smooth'});
    }
    links.forEach(function(l,i){
      l.addEventListener('click',function(e){
        e.preventDefault();
        mark(i);
        goTo(i);
        if(history.replaceState) history.replaceState(null,'','#'+ids[i]);
      });
    });
    var raf=false;
    function spy(){
      raf=false;
      var line=nav.getBoundingClientRect().bottom+10, best=null, bestTop=-1e9;
      ids.forEach(function(id,i){
        var el=document.getElementById(id); if(!el) return;
        var top=el.getBoundingClientRect().top;
        if(top<=line && top>bestTop){ bestTop=top; best=i; }
      });
      if(best==null){ if((window.scrollY||0)<60) mark(0); return; }
      mark(best);
    }
    window.addEventListener('scroll',function(){ if(!raf){ raf=true; requestAnimationFrame(spy); } },{passive:true});
    window.addEventListener('hashchange',function(){ var i=byHash(); if(i!=null) mark(i); spy(); });
    var h0=byHash(); if(h0!=null){ mark(h0); setTimeout(function(){ goTo(h0); },60); }
    spy();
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
          var txt=m.status==='live'?'مباشر':m.status==='ended'?'انتهت':(m.statusText||'لم تبدأ');
          if(st){ st.textContent=txt; st.className='mbadge'+(m.status==='live'?' live':m.status==='ended'?' done':''); }
          var sh=row.querySelector('[data-role=scoreh]'), sa=row.querySelector('[data-role=scorea]');
          var hv=(m.score&&m.score.h!=null)?String(m.score.h):'', av=(m.score&&m.score.a!=null)?String(m.score.a):'';
          if(sh && sh.textContent!==hv) sh.textContent=hv;
          if(sa && sa.textContent!==av) sa.textContent=av;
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
${jsonld.itemListElement.length ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</body>
</html>`;
}


/* ---------- صفحة سياسة الخصوصية ---------- */
const LEGAL_CSS = `
.legalpage{max-width:820px;margin:0 auto;padding:22px 16px 46px}
.legalhead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0 16px;border-bottom:1px solid var(--line);margin-bottom:22px;flex-wrap:wrap}
.legalhead .brand-logo svg{height:40px;width:auto;color:#12161c}
.backlink{font-size:13px;font-weight:700;color:var(--hot);border:1px solid var(--line);border-radius:999px;padding:6px 14px}
.legalpage h1{font-size:26px;margin:0 0 6px}
.legalpage .lead{font-size:14px;color:var(--dim);margin:0 0 18px;line-height:1.9}
.legalpage h2{font-size:16.5px;margin:22px 0 8px;display:flex;align-items:center;gap:8px}
.legalpage h2::before{content:"";width:4px;height:17px;border-radius:3px;background:var(--hot);flex:0 0 auto}
.legalpage p{font-size:14.5px;line-height:1.95;margin:0 0 10px;color:var(--txt)}
.legalpage ul{margin:0 0 10px;padding-inline-start:20px}
.legalpage li{font-size:14.5px;line-height:1.95;margin-bottom:4px}
.legalpage a{color:var(--hot);text-decoration:underline}
.updated{display:inline-block;font-size:12.5px;color:var(--dim);background:var(--bg2);border-radius:8px;padding:4px 10px;margin-top:6px}
.legalbox{border:1px solid var(--line);border-radius:var(--radius);padding:18px 18px 8px;background:var(--card)}
`;

function renderPrivacy(cfg) {
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const CONTACT = 'ahmedm1993eg@gmail.com';
  const UPDATED = '٢٥ ديسمبر ٢٠٢٦';
  const ogImg = SITE + '/og.jpg';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>سياسة الخصوصية | ترند ٢٤ — Trend 24</title>
<meta name="description" content="سياسة الخصوصية في ترند ٢٤: إيه اللي الموقع بيجمعه، وإيه اللي مش بيجمعه، وإزاي بيتعامل مع الترند والأخبار والروابط.">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${SITE}/privacy">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/privacy">
<meta property="og:title" content="سياسة الخصوصية | ترند ٢٤">
<meta property="og:description" content="إيه اللي الموقع بيجمعه، وإيه اللي مش بيجمعه.">
<meta property="og:image" content="${ogImg}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <h1>سياسة الخصوصية</h1>
  <p class="lead">ترند ٢٤ موقع بيجمع الترند والأخبار من مصادرها العامة ويعرضها في صفحة واحدة. الصفحة دي بتوضح ببساطة إيه اللي بيحصل لما تزور الموقع.</p>

  <div class="legalbox">
    <h2>إيه اللي بنجمعه</h2>
    <p>الموقع مش بيعمل حسابات للزوار، ومش بيطلب منك اسم ولا إيميل ولا رقم تليفون ولا أي بيانات شخصية عشان تستخدمه.</p>
    <p>بنستخدم إحصائيات زيارات عامة (زي عدد الزيارات والصفحات اللي بتتفتح ونوع المتصفح والبلد) عشان نعرف إيه اللي بيتقرأ أكتر ونحسّن الموقع. الإحصائيات دي مجمّعة ومش بتربط الزيارة بشخص معيّن.</p>
    <p>الموقع بيستخدم كوكيز أساسية لتشغيل الصفحة وتحديث المحتوى. لو استخدمنا أداة تحليلات أو إعلانات من طرف تالت، ممكن تحط كوكيز خاصة بيها، وساعتها الصفحة دي هتتحدّث.</p>

    <h2>الإعلانات والكوكيز</h2>
    <p>الموقع بيعرض إعلانات من Google AdSense. جوجل كمورّد طرف تالت بتستخدم كوكيز لعرض إعلانات للزوار بناءً على زياراتهم السابقة للموقع ده أو مواقع تانية.</p>
    <p>استخدام جوجل لكوكيز الإعلانات بيخلي جوجل وشركائها يعرضوا إعلانات للزوار بناءً على زيارتهم للموقع ده و/أو مواقع تانية على الإنترنت.</p>
    <p>تقدر توقف الإعلانات المخصصة من <a href="https://www.google.com/settings/ads" target="_blank" rel="noopener">إعدادات إعلانات جوجل</a>، وتقدر توقف كوكيز المورّدين التالتين من <a href="https://www.aboutads.info/choices/" target="_blank" rel="noopener">aboutads.info</a>. ومعلومات أكتر عن طريقة جوجل في استخدام الكوكيز في <a href="https://policies.google.com/technologies/ads" target="_blank" rel="noopener">صفحة جوجل للإعلانات</a>.</p>
    <p>زوار أوروبا بيشوفوا بانر موافقة قبل ما تتحمل إعلانات جوجل، ويقدروا يرفضوها. تفاصيل أنواع الكوكيز وإزاي تتحكم فيها في <a href="/cookies">سياسة الكوكيز</a>.</p>

    <h2>الترند والأخبار من مصادرها</h2>
    <p>المحتوى اللي بيتعرض (الترند، الأخبار، نتايج الماتشات، الألعاب، الأكثر قراءة) بيتم جمعه أوتوماتيك من مصادر عامة ومتاحة للجميع، وكل عنصر بيوصل للمصدر الأصلي بلينك. إحنا مش بنملك المحتوى ده ومش بننسبه لنفسنا.</p>
    <p>لو أنت صاحب محتوى وليك ملاحظة على ظهوره، كلّمنا على الإيميل اللي تحت وهنراجعه.</p>

    <h2>مفيش حسابات ومفيش مدفوعات</h2>
    <p>الموقع مش فيه تسجيل دخول للزوار، ومش بيبيع أي حاجة، ومش بيطلب أي بيانات دفع. مفيش اشتراكات ولا محفظة ولا أي معاملة مالية.</p>

    <h2>محتوى غير لائق</h2>
    <p>الموقع بيفلتر المحتوى الجنسي أوتوماتيك قبل ما يظهر، وبيستبعد الكلمات والمصادر اللي بتخالف ده.</p>

    <h2>روابط لمواقع تانية</h2>
    <p>الصفحة فيها روابط بتودّي على مواقع خارجية (مواقع الأخبار والمصادر). المواقع دي ليها سياسات خصوصية خاصة بيها، وإحنا مش مسؤولين عن طريقة تعاملها مع بياناتك.</p>

    <h2>التواصل</h2>
    <p>لأي سؤال عن الخصوصية أو ملاحظة على محتوى: <a href="mailto:${CONTACT}">${CONTACT}</a></p>

    <p class="updated">آخر تحديث: ${UPDATED}</p>
  </div>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/about">عن الموقع</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/cookies">سياسة الكوكيز</a> · <a href="/contact">اتصل بنا</a> · <a href="/">الصفحة الرئيسية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
  ${cfg && cfg.live ? '' : `<div class="keyrow"><a class="keylink" href="/admin" aria-label="لوحة التحكم" title="لوحة التحكم"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3m-3 0h3v3"/></svg></a></div>`}
</div>
</body>
</html>`;
}

/* ---------- سياسة الكوكيز ---------- */
function renderCookies(cfg) {
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const CONTACT = 'ahmedm1993eg@gmail.com';
  const UPDATED = '٢٥ ديسمبر ٢٠٢٦';
  const ogImg = SITE + '/og.jpg';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>سياسة الكوكيز | ترند ٢٤ — Trend 24</title>
<meta name="description" content="سياسة الكوكيز في ترند ٢٤: أنواع الكوكيز اللي الموقع بيستخدمها، كوكيز إعلانات جوجل، وإزاي تتحكم فيها أو ترفضها.">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${SITE}/cookies">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/cookies">
<meta property="og:title" content="سياسة الكوكيز | ترند ٢٤">
<meta property="og:description" content="أنواع الكوكيز، وكوكيز إعلانات جوجل، وإزاي تتحكم فيها.">
<meta property="og:image" content="${ogImg}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <h1>سياسة الكوكيز</h1>
  <p class="lead">الصفحة دي بتوضح إيه الكوكيز اللي ترند ٢٤ بيستخدمها، وإيه اللي بيحطه غيرنا (زي جوجل)، وإزاي تتحكم فيها.</p>

  <div class="legalbox">
    <h2>إيه هي الكوكيز</h2>
    <p>الكوكيز ملفات صغيرة المتصفح بيحفظها لما تزور موقع. بتخلي الموقع يفتكر اختياراتك، وبتساعد في قياس الزيارات، وبتستخدم في الإعلانات. فيه كمان تقنيات شبهها زي التخزين المحلي (localStorage) وبنستخدمها في حفظ اختيارك للموافقة.</p>

    <h2>الكوكيز الأساسية</h2>
    <p>دي لازم الموقع يشتغل بيها: تحميل الصفحة، التصميم، وحفظ اختيارك في بانر الموافقة (مفتاح <code>t24-consent</code> في التخزين المحلي). مش بتستخدم لتتبعك في مواقع تانية.</p>

    <h2>كوكيز الإعلانات (جوجل ومورّدين تالتين)</h2>
    <p>الموقع بيعرض إعلانات من Google AdSense. جوجل كمورّد طرف تالت بتستخدم كوكيز لعرض إعلانات للزوار بناءً على زياراتهم السابقة للموقع ده أو مواقع تانية.</p>
    <p>كوكيز الإعلانات بتخلي جوجل وشركائها يعرضوا إعلانات مبنية على زيارتك للموقع ده و/أو مواقع تانية على الإنترنت.</p>
    <p>التحكم: <a href="https://www.google.com/settings/ads" target="_blank" rel="noopener">إعدادات إعلانات جوجل</a> لإيقاف الإعلانات المخصصة، و<a href="https://www.aboutads.info/choices/" target="_blank" rel="noopener">aboutads.info</a> لإيقاف كوكيز مورّدين تالتين، وتفاصيل أكتر في <a href="https://policies.google.com/technologies/ads" target="_blank" rel="noopener">سياسة جوجل للإعلانات</a>.</p>

    <h2>الموافقة لزوار أوروبا</h2>
    <p>لو بتزور من أوروبا، بيظهرلك بانر موافقة قبل ما تتحمل إعلانات جوجل. «موافق» بيحمّل الإعلانات، و«رفض» بيمنعها. اختيارك بيتحفظ على جهازك وممكن تغيّره في أي وقت بمسح بيانات الموقع من المتصفح.</p>

    <h2>إزاي تتحكم في الكوكيز من المتصفح</h2>
    <p>تقدر تمنع أو تمسح الكوكيز من إعدادات المتصفح (كروم، سفاري، فايرفوكس، إيدج). لو منعت الكوكيز الأساسية، ممكن بعض أجزاء الموقع ماتشتغلش صح.</p>

    <h2>التواصل</h2>
    <p>لأي سؤال عن الكوكيز: <a href="mailto:${CONTACT}">${CONTACT}</a></p>

    <p class="updated">آخر تحديث: ${UPDATED}</p>
  </div>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/about">عن الموقع</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/contact">اتصل بنا</a> · <a href="/">الصفحة الرئيسية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
</div>
</body>
</html>`;
}

/* ---------- عن الموقع ---------- */
function renderAbout(cfg) {
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const CONTACT = 'ahmedm1993eg@gmail.com';
  const UPDATED = '١١ ديسمبر ٢٠٢٦';
  const ogImg = SITE + '/og.jpg';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>عن ترند ٢٤ | Trend 24</title>
<meta name="description" content="عن ترند ٢٤: إيه الموقع بيعمله، المحتوى بييجي منين، وإزاي بنكتب الملخصات بالعربي.">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${SITE}/about">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/about">
<meta property="og:title" content="عن ترند ٢٤">
<meta property="og:description" content="إيه الموقع بيعمله، والمحتوى بييجي منين.">
<meta property="og:image" content="${ogImg}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <h1>عن ترند ٢٤</h1>
  <p class="lead">ترند ٢٤ صفحة عربية واحدة بتجمع الترند والأخبار اللي الناس بتدور عليها في مصر والخليج والعالم، وبتكتب لكل واحد فيهم سطرين أو تلاتة بالعربي تشرح الحكاية اللي وراه.</p>

  <div class="legalbox">
    <h2>الموقع بيعمل إيه</h2>
    <p>الصفحة الرئيسية بتعرض أكتر الكلمات بحثًا على جوجل في مصر ودول الخليج والعالم العربي، وأخبار الساعة، وأكتر الصفحات قراءة على ويكيبيديا العربية، والأكثر لعبًا على ستيم، ونتايج الماتشات. كل ده في صفحة واحدة، وبيتحدّث لوحده كل ١٠ دقايق.</p>

    <h2>المحتوى بييجي منين</h2>
    <p>الترند من جوجل ترند الرسمي، والأخبار من صفحات المصادر العامة اللي بتعرض محتواها في RSS (زي الجزيرة، BBC عربي، CNN عربي، اليوم السابع، وجوجل نيوز)، وويكيبيديا العربية، وستيم، ونتايج الماتشات. كل عنصر بيوصل للمصدر الأصلي بلينك، واسم المصدر مكتوب جنبه.</p>

    <h2>إحنا بنكتب إيه بنفسنا</h2>
    <p>لكل ترند وكل خبر بنكتب ملخص قصير بالمصري من عندنا: ليه الكلمة دي داخلة الترند دلوقت، وإيه اللي ورا الخبر. الملخص بيتكتب من نص الخبر نفسه ومن العناوين المرتبطة بيه، مش منسوخ من المصدر، ومفيش فيه أرقام ولا أسماء مش موجودة في المصدر. وكل صفحة فيها قايمة بالعناوين اللي اتكتب منها التفسير مع اسم مصدرها.</p>
    <p>يعني شغلنا هو التفسير والترتيب والوصل: الترند بيوصل بسرعة، والتفسير بيوصل بالعربي، والمصدر الأصلي دايمًا موجود تحت.</p>

    <h2>الحدود والشفافية</h2>
    <p>إحنا مش بنملك الأخبار ومش بننسبها لنفسنا. لو لقيت معلومة غلط أو محتوى مش مناسب، كلّمنا على الإيميل اللي تحت وهنراجعه ونشيله لو لازم.</p>
    <p>الموقع مش فيه حسابات للزوار ولا مدفوعات ولا اشتراكات، ومش بيطلب أي بيانات شخصية عشان تستخدمه. تفاصيل أكتر في <a href="/privacy">سياسة الخصوصية</a>.</p>

    <h2>التواصل</h2>
    <p>لأي سؤال أو ملاحظة: <a href="mailto:${CONTACT}">${CONTACT}</a></p>

    <p class="updated">آخر تحديث: ${UPDATED}</p>
  </div>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/terms">شروط الاستخدام</a> · <a href="/contact">اتصل بنا</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/">الصفحة الرئيسية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
</div>
</body>
</html>`;
}

/* ---------- صفحة الخبر ---------- */
const SECTION_LABEL = { news: 'أخبار', games: 'ألعاب', worldnews: 'العالم', social: 'ترند السوشيال', facebook: 'فيسبوك', trend: 'ترند' };

const ARTICLE_CSS = `
.artpage{max-width:820px;margin:0 auto;padding:22px 16px 46px}
.arthead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0 16px;border-bottom:1px solid var(--line);margin-bottom:18px;flex-wrap:wrap}
.arthead .brand-logo svg{height:40px;width:auto;color:#12161c}
.artsec{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;color:#fff;background:var(--hot);border-radius:999px;padding:4px 12px}
.artpage h1{font-size:25px;line-height:1.6;margin:12px 0 10px}
.artmeta{display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;color:var(--dim);margin-bottom:4px}
.artmeta b{color:var(--txt);font-weight:700}
.artimg{width:100%;border-radius:var(--radius);display:block;margin:16px 0 6px;border:1px solid var(--line);background:var(--bg2)}
.artcredit{font-size:11.5px;color:var(--dim);margin:0 0 18px}
.artbody p{font-size:16.5px;line-height:2.05;margin:0 0 14px;color:var(--txt)}
.artbody p.hookline{font-size:19.5px;font-weight:700;line-height:1.95}
.artsrc{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:22px 0 0;padding:14px 16px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card)}
.artsrc a.srcbtn{background:var(--hot);color:#fff;border-radius:999px;padding:9px 18px;font-weight:800;font-size:13.5px}
.artsrc span{font-size:13px;color:var(--dim)}
.artshare{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.artshare a,.artshare button{border:1px solid var(--line);border-radius:999px;padding:8px 16px;font-size:13px;font-weight:700;background:var(--card);color:var(--txt);cursor:pointer;font-family:inherit}
.artnote{font-size:12px;color:var(--dim);margin-top:16px;line-height:1.9}
.artpending{display:inline-block;font-size:12px;color:var(--dim);background:var(--bg2);border-radius:8px;padding:4px 10px;margin:0 0 14px}
.artrel{margin:22px 0 0;padding:14px 16px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card)}
.artrel h2{font-size:14px;margin:0 0 10px;color:var(--txt)}
.artrel ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:9px}
.artrel li{font-size:13.5px;line-height:1.85;border-bottom:1px solid var(--line);padding-bottom:8px}
.artrel li:last-child{border-bottom:0;padding-bottom:0}
.artrel li a{color:var(--txt);font-weight:700}
.artrel li span{display:block;font-size:11.5px;color:var(--dim);margin-top:2px}
`;

function splitHook(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return { hook: '', rest: '' };
  const m = t.match(/^(.{25,240}?[.؟!…])\s+([\s\S]+)$/u);
  if (m) return { hook: m[1], rest: m[2] };
  return { hook: t, rest: '' };
}

function renderArticle(it, cfg, opts) {
  opts = opts || {};
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const pageUrl = SITE + '/n/' + it.id;
  const secLabel = SECTION_LABEL[it.section] || 'أخبار';
  const text = String(it.art || it.summary || '').trim();
  const { hook, rest } = splitHook(text);
  const relNews = (it.news || []).filter((n) => n && n.title && n.url);
  const bodyHtml = (hook ? `<p class="hookline">${esc(hook)}</p>` : '') + (rest ? `<p>${esc(rest)}</p>` : '');
  const img = /^https?:/.test(String(it.image || '')) ? it.image : '';
  const credit = img ? imgCredit(it, img) : '';
  const ogImg = img || (SITE + '/og.jpg');
  let when = '';
  try {
    when = new Date(it.publishedAt || Date.now()).toLocaleString('ar-EG', {
      timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    });
  } catch { when = ''; }
  const title = String(it.title || '');
  const shareText = title + '\n' + pageUrl;
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'NewsArticle',
    headline: String(it.title || '').slice(0, 110),
    datePublished: it.publishedAt ? new Date(it.publishedAt).toISOString() : new Date().toISOString(),
    url: pageUrl,
    image: img ? [img] : [SITE + '/og.jpg'],
    publisher: { '@type': 'Organization', name: 'ترند ٢٤ | Trend 24' },
    isBasedOn: it.sourceUrl || it.url || undefined,
  };
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(String(it.title || '').slice(0, 95))} | ترند ٢٤</title>
<meta name="description" content="${esc(String(hook || text || it.title || '').slice(0, 180))}">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${pageUrl}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${pageUrl}">
<meta property="og:title" content="${esc(String(it.title || '').slice(0, 95))}">
<meta property="og:description" content="${esc(String(hook || text || '').slice(0, 180))}">
<meta property="og:image" content="${esc(ogImg)}">
<meta property="og:image:alt" content="${esc(img ? title : 'ترند ٢٤ | Trend 24')}">
${img ? '' : `<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">`}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(String(it.title || '').slice(0, 95))}">
<meta name="twitter:description" content="${esc(String(hook || text || '').slice(0, 180))}">
<meta name="twitter:image" content="${esc(ogImg)}">
<meta name="twitter:image:alt" content="${esc(img ? title : 'ترند ٢٤ | Trend 24')}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}${ARTICLE_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="artpage">
  <div class="arthead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <span class="artsec">${esc(secLabel)}</span>
  <h1>${esc(it.title)}</h1>
  <div class="artmeta">
    <span>المصدر: <b>${esc(it.source || '')}</b></span>
    ${when ? `<span>${esc(when)} بتوقيت القاهرة</span>` : ''}
  </div>

  ${img ? `<img class="artimg" src="${esc(img)}" alt="" loading="eager" referrerpolicy="no-referrer">
  <p class="artcredit">${credit ? 'الصورة من ' + esc(credit) : 'صورة توضيحية'}</p>` : ''}

  <div class="artbody">${bodyHtml}</div>

  ${relNews.length ? `<div class="artrel"><h2>عناوين مرتبطة بالخبر</h2><ul>${relNews.map((n) => `<li><a href="${esc(n.url)}" target="_blank" rel="noopener nofollow">${esc(n.title)}</a><span>${esc(n.source || 'المصدر')}</span></li>`).join('')}</ul></div>` : ''}

  <div class="artsrc">
    <a class="srcbtn" href="${esc(it.sourceUrl || it.url)}" target="_blank" rel="noopener nofollow">الخبر من ${esc(it.source || 'المصدر')}</a>
    <span>الملخص بتحرير ترند ٢٤، والتفاصيل الكاملة عند المصدر.</span>
  </div>

  <div class="artshare">
    <a href="https://wa.me/?text=${encodeURIComponent(shareText)}" target="_blank" rel="noopener">شير واتساب</a>
    <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(pageUrl)}" target="_blank" rel="noopener">شير فيسبوك</a>
    <a href="https://x.com/intent/tweet?text=${encodeURIComponent(title)}&amp;url=${encodeURIComponent(pageUrl)}" target="_blank" rel="noopener">شير على إكس</a>
    <a href="https://t.me/share/url?url=${encodeURIComponent(pageUrl)}&amp;text=${encodeURIComponent(title)}" target="_blank" rel="noopener">شير تليجرام</a>
    <button type="button" id="copy-article-link" data-url="${esc(pageUrl)}">انسخ اللينك</button>
    <span id="copy-article-status" role="status" class="artnote"></span>
  </div>

  <p class="artnote">ترند ٢٤ بيجمع الأخبار من مصادرها العامة وبيعيد صياغتها بالعربي في ملخص قصير، وكل خبر ليه لينك للمصدر الأصلي. لو أنت صاحب المحتوى وليك ملاحظة، كلّمنا على <a href="mailto:ahmedm1993eg@gmail.com">ahmedm1993eg@gmail.com</a>.</p>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/about">عن الموقع</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/contact">اتصل بنا</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/">الصفحة الرئيسية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
  ${cfg && cfg.live ? '' : `<div class="keyrow"><a class="keylink" href="/admin" aria-label="لوحة التحكم" title="لوحة التحكم"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3m-3 0h3v3"/></svg></a></div>`}
</div>
<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>
<script>
  document.getElementById('copy-article-link').addEventListener('click', async function () {
    var status = document.getElementById('copy-article-status');
    try {
      await navigator.clipboard.writeText(this.dataset.url);
      status.textContent = 'اللينك اتنسخ';
    } catch (_) {
      status.textContent = '';
      window.prompt('انسخ لينك الخبر:', this.dataset.url);
    }
  });
</script>
</body>
</html>`;
}

function renderArticleMissing(cfg) {
  cfg = cfg || {};
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>الخبر مش موجود | ترند ٢٤</title>
<meta name="robots" content="noindex,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>
  <h1>الخبر ده مش موجود</h1>
  <p class="lead">الصفحة دي ممكن تكون خرجت من الترند أو اتشالت من اللوحة. تعالا نشوف اللي على الترند دلوقت.</p>
  <div class="legalbox"><p><a href="/">الرجوع للصفحة الرئيسية</a></p></div>
</div>
</body>
</html>`;
}


// صفحة شروط الاستخدام
function renderTerms(cfg) {
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const UPDATED = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  const CONTACT = 'ahmedm1993eg@gmail.com';
  const ogImg = SITE + '/og.jpg';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>شروط الاستخدام | ترند ٢٤ — Trend 24</title>
<meta name="description" content="شروط استخدام ترند ٢٤: إيه اللي مسموح في استخدام الموقع والمحتوى، وحقوق المصادر، وإزاي بنتعامل مع التصحيح والشكاوى.">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${SITE}/terms">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/terms">
<meta property="og:title" content="شروط الاستخدام | ترند ٢٤">
<meta property="og:description" content="شروط استخدام الموقع والمحتوى.">
<meta property="og:image" content="${ogImg}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <h1>شروط الاستخدام</h1>
  <p class="lead">باستخدامك ترند ٢٤، إنت موافق على الشروط اللي تحت. الشروط دي بسيطة وهدفها إن الموقع يفضل واضح ومفيد للقارئ وللمصادر اللي بنعتمد عليها.</p>

  <div class="legalbox">
    <h2>١. الموقع بيعرض إيه</h2>
    <p>ترند ٢٤ بيجمع الترند والأخبار من مصادرها العامة ويعرضها في صفحة واحدة، ومعاها تفسير قصير مكتوب من عندنا بالمصري يشرح الحكاية اللي ورا كل ترند أو خبر. المحتوى الأصلي ملك أصحابه، وكل عنصر فيه لينك للمصدر واسمه مكتوب جنبه.</p>

    <h2>٢. استخدام المحتوى</h2>
    <p>مسموح لك تقرا وتشارك لينكات صفحات الموقع. مش مسموح تنسخ التفسير اللي بنكتبه وتنشره على إنه شغلك، ولا تعيد نشر المحتوى بشكل آلي أو جماعي، ولا تستخدم الموقع في أي حاجة مخالفة للقانون.</p>

    <h2>٣. دقة المعلومات</h2>
    <p>إحنا بننقل اللي المصادر بتقوله، وبنكتب التفسير من نص الخبر نفسه من غير ما نخترع أرقام أو أسماء. برضه الأخبار بتتغير، فلو لقيت معلومة قديمة أو غلط، المصدر الأصلي هو المرجع، وإحنا بنصحّح بمجرد ما نعرف.</p>

    <h2>٤. الإعلانات والروابط الخارجية</h2>
    <p>الموقع بيعرض إعلانات من شبكات إعلانية، وممكن يكون فيه لينكات لمواقع تانية. إحنا مش مسؤولين عن محتوى المواقع التانية ولا عن سياساتها. تفاصيل الكوكيز في <a href="/privacy">سياسة الخصوصية</a>.</p>

    <h2>٥. التصحيح والشكاوى</h2>
    <p>لو شايف إن خبر غلط، أو إن فيه محتوى مش مناسب، أو إن حاجة من حقك اتستخدمت بشكل غلط، كلّمنا على <a href="mailto:${CONTACT}">${CONTACT}</a> وهنراجع الطلب ونشيل أو نصحّح في أسرع وقت. لو المحتوى بتاعك وطلبك إزالة، بنشيله.</p>

    <h2>٦. تغييرات على الشروط</h2>
    <p>ممكن نحدّث الشروط دي من وقت للتاني، وآخر تحديث بيبان تحت. استمرارك في استخدام الموقع بعد التحديث معناه إنك موافق على النسخة الجديدة.</p>

    <p class="updated">آخر تحديث: ${UPDATED}</p>
  </div>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/about">عن الموقع</a> · <a href="/contact">اتصل بنا</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/">الصفحة الرئيسية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
</div>
</body>
</html>`;
}

// صفحة اتصل بنا + فورم بيوصلنا فعلاً
function renderContact(cfg, opts) {
  cfg = cfg || {};
  const SITE = process.env.SITE_URL || 'https://trend24news.vercel.app';
  const o = opts || {};
  const CONTACT = 'ahmedm1993eg@gmail.com';
  const ogImg = SITE + '/og.jpg';
  const sent = o.sent ? `<div class="legalbox" style="border-color:#16a34a"><h2 style="margin-top:0">وصلتنا رسالتك</h2><p>شكرًا، الرسالة وصلت وهنقراها. لو محتاج رد، اكتب إيميلك في الرسالة وهنرد عليه.</p></div>` : '';
  const err = o.error ? `<div class="legalbox" style="border-color:#dc2626"><h2 style="margin-top:0">الرسالة مش وصلت</h2><p>${esc(o.error)}</p></div>` : '';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>اتصل بنا | ترند ٢٤ — Trend 24</title>
<meta name="description" content="اتصل بترند ٢٤: ابعت تصحيح خبر، اقترح ترند، أو كلّمنا عن أي محتوى أو إعلان على الموقع.">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#ffffff">
${ADSENSE}
<link rel="canonical" href="${SITE}/contact">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ترند ٢٤ | Trend 24">
<meta property="og:locale" content="ar_EG">
<meta property="og:url" content="${SITE}/contact">
<meta property="og:title" content="اتصل بنا | ترند ٢٤">
<meta property="og:description" content="ابعت تصحيح خبر أو اقتراح أو ملاحظة.">
<meta property="og:image" content="${ogImg}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔥</text></svg>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">
<style>${CSS}${LEGAL_CSS}</style><style>${designCss(cfg)}
.cform{display:grid;gap:10px;margin-top:10px}
.cform label{font-weight:700;font-size:14px}
.cform input,.cform textarea{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:var(--card);color:var(--txt)}
.cform textarea{min-height:140px;resize:vertical}
.cform button{margin-top:6px;padding:12px 18px;border:0;border-radius:10px;background:var(--hot);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.hint{font-size:12.5px;color:var(--dim)}
</style>
</head>
<body>
<div class="legalpage">
  <div class="legalhead">
    <a class="brand" href="/" aria-label="ترند ٢٤ — الصفحة الرئيسية"><span class="brand-logo">${BRAND_SVG}</span></a>
    <a class="backlink" href="/">الرجوع للرئيسية</a>
  </div>

  <h1>اتصل بنا</h1>
  <p class="lead">لو لقيت خبر غلط، أو ترند محتاج تفسير، أو عندك ملاحظة على الموقع أو الإعلانات، اكتب لنا من هنا. الرسالة بتوصل لمحرر الموقع مباشرة.</p>
  ${sent}${err}
  <div class="legalbox">
    <h2>ابعت رسالة</h2>
    <form class="cform" method="post" action="/contact">
      <label for="cname">اسمك (اختياري)</label>
      <input id="cname" name="name" maxlength="80" autocomplete="name" placeholder="اسمك">
      <label for="cemail">إيميلك (لو عايز رد)</label>
      <input id="cemail" name="email" type="email" maxlength="120" autocomplete="email" placeholder="name@example.com">
      <label for="cmsg">الرسالة</label>
      <textarea id="cmsg" name="message" required maxlength="4000" placeholder="اكتب رسالتك هنا…"></textarea>
      <input type="text" name="site" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
      <button type="submit">ابعت الرسالة</button>
      <p class="hint">أو على الإيميل مباشرة: <a href="mailto:${CONTACT}">${CONTACT}</a></p>
    </form>
  </div>

  <div class="legalbox">
    <h2>باقي الصفحات</h2>
    <p><a href="/about">عن ترند ٢٤</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/">الصفحة الرئيسية</a></p>
  </div>

  <div class="fline" style="margin-top:22px"><span>© ${new Date().getFullYear()} ترند ٢٤</span><span><a href="/about">عن الموقع</a> · <a href="/terms">شروط الاستخدام</a> · <a href="/privacy">سياسة الخصوصية</a></span></div>
  <div class="fname"><b>ترند ٢٤</b> (Trend 24) — الموقع بيجمع المحتوى من مصادره ويحيل للرابط الأصلي، ومش بيعرض أي محتوى غير لائق.</div>
</div>
</body>
</html>`;
}

module.exports = { renderPage, renderPrivacy, renderCookies, renderAbout, renderTerms, renderContact, renderArticle, renderArticleMissing, prepare, matchesSection, itemKey, esc, CSS };
