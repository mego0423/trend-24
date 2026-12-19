/* ترند ٢٤ — تحميل مباشر في المتصفح: بيجيب الترند الجديد كل ما حد يفتح الصفحة */
(function () {
  'use strict';
  var ARAB = [{ code: 'SA', name: 'السعودية' }, { code: 'AE', name: 'الإمارات' }, { code: 'KW', name: 'الكويت' },
    { code: 'QA', name: 'قطر' }, { code: 'MA', name: 'المغرب' }, { code: 'DZ', name: 'الجزائر' },
    { code: 'TN', name: 'تونس' }, { code: 'JO', name: 'الأردن' }, { code: 'LB', name: 'لبنان' }, { code: 'IQ', name: 'العراق' }];
  var WORLD = [{ code: 'US', name: 'أمريكا' }, { code: 'GB', name: 'بريطانيا' }];
  var NEWS = [{ id: 1, name: 'الجزيرة' }, { id: 2, name: 'BBC عربي' }, { id: 3, name: 'CNN عربي' }, { id: 4, name: 'جوجل نيوز' }, { id: 5, name: 'اليوم السابع' }];
  var GAMENEWS = [{ id: 1, name: 'تروجيمنج' }, { id: 2, name: 'VGA4A' }, { id: 3, name: 'عرب هاردوير' }, { id: 4, name: 'PC Gamer' }, { id: 5, name: 'Eurogamer' }];
  var live = document.getElementById('live');
  if (!live) return;

  function wikiArt(t){var s=String(t||'ت').trim(),c=s.slice(0,1)||'ت',h=0;for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;var u=h%360;var svg='<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84"><rect width="84" height="84" fill="hsl('+u+',70%,55%)"/><text x="42" y="56" font-size="36" font-family="Tahoma,Arial" fill="#fff" text-anchor="middle">'+c+'</text></svg>';return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function nf(n) { return Number(n || 0).toLocaleString('en-US'); }
  function shortN(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + ' مليون';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + ' ألف';
    return nf(n);
  }
  function ago(ts) {
    if (!ts) return '';
    var s = (Date.now() - ts) / 1000;
    if (s < 90) return 'دلوقتي';
    if (s < 3600) return 'قبل ' + Math.round(s / 60) + ' دقيقة';
    if (s < 86400) return 'قبل ' + Math.round(s / 3600) + ' ساعة';
    if (s < 172800) return 'امبارح';
    return 'قبل ' + Math.round(s / 86400) + ' يوم';
  }
  function share(t, u) { return 'https://wa.me/?text=' + encodeURIComponent(t + '\n' + u); }
  function get(url) {
    return fetch(url, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); });
  }
  function txt(el) { return el ? (el.textContent || '').trim() : ''; }
  function excerpt(t) {
    t = String(t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.length < 35) return '';
    if (t.length > 150) { t = t.slice(0, 150); var c = t.lastIndexOf(' '); if (c > 90) t = t.slice(0, c); t += '…'; }
    return t;
  }

  function parseTraffic(s) {
    var m = String(s || '').replace(/[,\s]/g, '').toLowerCase().match(/([\d.]+)\s*([km]?)/);
    if (!m) return 0;
    return Math.round(parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
  }

  function parseGT(xml, code, name) {
    var doc = new DOMParser().parseFromString(xml, 'text/xml');
    var items = [].slice.call(doc.getElementsByTagName('item'));
    return items.map(function (it, i) {
      var news = [].slice.call(it.getElementsByTagName('ht:news_item')).map(function (n) {
        return { title: txt(n.getElementsByTagName('ht:news_item_title')[0]), url: txt(n.getElementsByTagName('ht:news_item_url')[0]), source: txt(n.getElementsByTagName('ht:news_item_source')[0]) };
      }).filter(function (n) { return n.title && n.url; });
      var traffic = txt(it.getElementsByTagName('ht:approx_traffic')[0]);
      return {
        rank: i + 1, title: txt(it.getElementsByTagName('title')[0]),
        trafficLabel: traffic, traffic: parseTraffic(traffic),
        image: txt(it.getElementsByTagName('ht:picture')[0]),
        url: (news[0] && news[0].url) || 'https://www.google.com/search?q=' + encodeURIComponent(txt(it.getElementsByTagName('title')[0])),
        news: news.slice(0, 3), countryName: name, country: code
      };
    }).filter(function (x) { return x.title; });
  }

  function parseFeed(xml, fallbackName) {
    var doc = new DOMParser().parseFromString(xml, 'text/xml');
    var items = [].slice.call(doc.getElementsByTagName('item'));
    if (!items.length) items = [].slice.call(doc.getElementsByTagName('entry'));
    return items.map(function (it) {
      var link = txt(it.getElementsByTagName('link')[0]);
      if (!link) { var l = it.getElementsByTagName('link')[0]; link = l ? l.getAttribute('href') : ''; }
      var d = txt(it.getElementsByTagName('pubDate')[0]) || txt(it.getElementsByTagName('published')[0]) || txt(it.getElementsByTagName('updated')[0]);
      var src = txt(it.getElementsByTagName('source')[0]);
      var desc = txt(it.getElementsByTagName('description')[0]) || txt(it.getElementsByTagName('summary')[0]);
      return { title: txt(it.getElementsByTagName('title')[0]), url: link, publishedAt: d ? Date.parse(d) || 0 : 0, source: (src && src.length < 40) ? src : fallbackName, summary: excerpt(desc) };
    }).filter(function (x) { return x.title && x.url; });
  }

  // نفس حساب id الخبر اللي في السيرفر (FNV-1a) عشان اللينك الداخلي يفضل زي ما هو
  function itemId(url) {
    var s = String(url || ''), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    var out = h.toString(36);
    while (out.length < 7) out = '0' + out;
    return out;
  }
  function newsHref(n) { var id = n.id || itemId(n.url); return '/n/' + id; }

  function hashStr(s) { var h = 0, t = String(s || ''); for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return Math.abs(h); }
  function pick(arr, seed) { return arr[hashStr(seed) % arr.length]; }
  function clip(t, n) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    var c = t.slice(0, n);
    c = c.slice(0, c.lastIndexOf(' ')) || c;
    return c.replace(/[\s،,.؛:]+$/, '') + '…';
  }
  function trendHook(it) {
    var c = it.countryName || 'مصر';
    var rel = it.news && it.news[0];
    if (it.rank === 1) return pick(['بيتصدر البحث في ' + c + ' دلوقت', 'الكلمة الأولى في البحث في ' + c + ' النهاردة', 'كل ' + c + ' بتدور عليها دلوقت'], it.title);
    if (it.rank <= 3) return pick(['من أول ٣ كلمات الناس بتدور عليها في ' + c, 'واحدة من أول ٣ ترندات في ' + c + ' النهاردة', 'دخلت قايمة أهم ٣ في ' + c], it.title);
    if (rel && rel.title) return 'الناس بتدور عليه بعد خبر: ' + clip(rel.title, 74);
    return pick(['واحد من أهم ترندات ' + c + ' النهاردة', 'من الترندات اللي بتزيد في ' + c, 'الناس في ' + c + ' بتدور عليه كتير'], it.title);
  }
  function newsHook(n) {
    var t = (n.title || '') + ' ' + (n.summary || '');
    var lead;
    if (/[?؟]/.test(n.title || '')) lead = pick(['السؤال اللي في الخبر:', 'الناس بتسأل:', 'الخبر بيرد على سؤال:'], t);
    else if (/(جنيه|دولار|سعر|أسعار|غلاء|زيادة|مرتب|معاش|بورصة|اقتصاد|استثمار)/.test(t)) lead = pick(['الفلوس في الخبر ده:', 'أسعار وأرقام:', 'الخبر الاقتصادي:'], t);
    else if (/(مباراة|منتخب|الأهلي|الزمالك|الدوري|هدف|لاعب|كأس|ملعب)/.test(t)) lead = pick(['الماتش:', 'الكورة النهاردة:', 'نتيجة وملعب:'], t);
    else if (/(وفاة|توفي|مقتل|جنازة|حادث|ضحايا|إصابات|انفجار)/.test(t)) lead = pick(['خبر محتاج وقفة:', 'باختصار:', 'الخبر كامل:'], t);
    else if (/(ذكاء اصطناعي|هاتف|تطبيق|أبل|آيفون|جوجل|سامسونج|إنترنت|تحديث|واتساب)/.test(t)) lead = pick(['الجديد في التكنولوجيا:', 'تحديث مهم:', 'الخبر التقني:'], t);
    else if (/[\d٠-٩]/.test(t)) lead = pick(['فيه أرقام في الخبر:', 'الأرقام:', 'الخبر بالأرقام:'], t);
    else lead = pick(['اللي في الخبر:', 'باختصار:', 'الحكاية:'], t);
    var body = clip(n.summary || '', 112);
    if (!body) return '';
    return lead + ' ' + body;
  }

  function card(it, big) {
    var rel = it.news && it.news[0];
    return '<article class="card' + (big ? ' big' : '') + '">' +
      '<div class="thumb' + (it.image ? '' : ' empty') + '"' + (it.image ? ' style="background-image:url(\'' + esc(it.image) + '\')"' : '') + '><span class="rank">' + it.rank + '</span></div>' +
      '<div class="cbody"><h3><a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a></h3>' +
      '<p class="hook">' + esc(trendHook(it)) + '</p>' +
      (rel ? '<p class="rel"><a href="' + esc(rel.url) + '" target="_blank" rel="noopener">' + esc(rel.title) + '</a>' + (rel.source ? ' <span class="src">— ' + esc(rel.source) + '</span>' : '') + '</p>'
           : '<p class="hook">واحد من أكتر الكلمات اللي الناس بتدور عليها في ' + esc(it.countryName || 'مصر') + ' دلوقت</p>') +
      '<div class="meta"><span class="heat">' + esc(it.trafficLabel || 'ترند') + ' بحث</span>' +
      '<a class="wa" href="' + esc(share(it.title, it.url)) + '" target="_blank" rel="noopener">شير</a></div></div></article>';
  }
  function row(it) {
    return '<li class="row"><span class="n">' + it.rank + '</span><a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a><span class="t">' + esc(it.trafficLabel || '') + '</span></li>';
  }
  function newsLi(n) {
    return '<li class="nrow"><a href="' + esc(newsHref(n)) + '">' + esc(n.title) + '</a>' +
      (newsHook(n) ? '<p class="nhook">' + esc(newsHook(n)) + '</p>' : '') +
      '<span class="nmeta"><span class="badge">' + esc(n.source) + '</span>' + (n.publishedAt ? '<span class="tm">' + ago(n.publishedAt) + '</span>' : '') + '</span></li>';
  }

  var state = { egypt: [], arab: {}, news: [], games: [], gameNews: [], world: {}, wiki: [] };

  function setSec(id, html) {
    if (!html) return;
    var el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }

  function draw() {
    if (state.egypt.length) {
      var top = state.egypt.slice(0, 5), rest = state.egypt.slice(5);
      setSec('sec-egypt',
        '<h1 id="egypt">ترند <span>مصر</span> دلوقت</h1>' +
        '<p class="sub">أكتر الكلمات بحثًا على جوجل في مصر آخر ٢٤ ساعة — بيتحدث أول ما تفتح الصفحة.</p>' +
        '<div class="grid">' + top.map(function (t, i) { return card(t, i === 0); }).join('') + '</div>' +
        (rest.length ? '<h2>باقي ترند مصر</h2><ul class="list">' + rest.map(row).join('') + '</ul>' : ''));
    }
    var arab = ARAB.filter(function (c) { return state.arab[c.code] && state.arab[c.code].length; });
    if (arab.length) {
      setSec('sec-arab',
        '<h2 id="arab">ترند الخليج والعالم العربي</h2>' +
        '<div class="chips" id="chips">' +
        arab.map(function (c, i) { return '<button class="chip' + (i === 0 ? ' on' : '') + '" data-code="' + c.code + '">' + esc(c.name) + '</button>'; }).join('') +
        '<button class="chip" data-code="all">كل الدول</button></div>' +
        arab.map(function (c, i) {
          return '<div class="cblock" data-code="' + c.code + '"' + (i === 0 ? '' : ' hidden') + '><h3>' + esc(c.name) + ' <em>' + state.arab[c.code].length + ' ترند</em></h3>' +
            '<ul class="list">' + state.arab[c.code].slice(0, 5).map(row).join('') + '</ul></div>';
        }).join(''));
      wireChips();
    }
    if (state.news.length) {
      setSec('sec-news', '<h2 id="news">أخبار دلوقت <em>' + state.news.length + ' خبر</em></h2><ul class="list">' + state.news.slice(0, 16).map(newsLi).join('') + '</ul>');
    }
    if (state.games.length || state.gameNews.length) {
      setSec('sec-games',
        '<h2 id="games">الألعاب</h2><p class="sub">الألعاب اللي الناس بتلعبها دلوقت على ستيم، وآخر أخبار الجيمنج.</p>' +
        (state.games.length ? '<div class="games">' + state.games.map(function (g) {
          return '<a class="gitem" href="' + esc(g.url) + '" target="_blank" rel="noopener">' +
            (g.image ? '<img src="' + esc(g.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') +
            '<span class="gt">' + esc(g.title) + '<span class="gv"><b>' + shortN(g.players) + '</b> بيلعبوها دلوقت</span></span></a>';
        }).join('') + '</div>' : '') +
        (state.gameNews.length ? '<ul class="list" style="margin-top:12px">' + state.gameNews.slice(0, 10).map(newsLi).join('') + '</ul>' : ''));
    }
    if (state.wiki.length) {
      setSec('sec-wiki', '<h2 id="wiki">الأكثر قراءة على ويكيبيديا العربية</h2><div class="wiki">' + state.wiki.map(function (w) {
        return '<a class="witem" href="' + esc(w.url) + '" target="_blank" rel="noopener">' +
          '<img src="' + esc(w.image || wikiArt(w.title)) + '" alt="" referrerpolicy="no-referrer">' +
          '<span class="wt">' + esc(w.title) + '<br><span class="wv">' + shortN(w.views) + ' قراءة</span></span></a>';
      }).join('') + '</div>');
    }
    var world = WORLD.filter(function (c) { return state.world[c.code] && state.world[c.code].length; });
    if (world.length) {
      setSec('sec-world', '<h2 id="world">بعد كده: ترند الأجانب</h2>' + world.map(function (c) {
        return '<div class="cblock"><h3>' + esc(c.name) + ' <em>Google Trends</em></h3><ul class="list">' + state.world[c.code].slice(0, 5).map(row).join('') + '</ul></div>';
      }).join(''));
    }
    var t = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    var lbl = document.querySelector('.live');
    if (lbl) lbl.innerHTML = '<span class="dot"></span>آخر تحديث ' + t;
    document.body.setAttribute('data-updated', String(Date.now()));
  }

  function wireChips() {
    var chips = document.getElementById('chips');
    if (!chips) return;
    var blocks = [].slice.call(document.querySelectorAll('.cblock[data-code]'));
    function apply(code) { blocks.forEach(function (el) { el.hidden = code !== 'all' && el.dataset.code !== code; }); }
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('.chip'); if (!b) return;
      [].forEach.call(chips.children, function (c) { c.classList.toggle('on', c === b); });
      var code = b.dataset.code;
      if (code !== 'all' && !state.arab[code]) {
        loadCountry(code).then(function (list) {
          if (!list.length) return;
          state.arab[code] = list;
          var name = (ARAB.filter(function (c) { return c.code === code; })[0] || {}).name || code;
          var div = document.createElement('div');
          div.className = 'cblock'; div.dataset.code = code;
          div.innerHTML = '<h3>' + esc(name) + ' <em>' + list.length + ' ترند</em></h3><ul class="list">' + list.slice(0, 5).map(row).join('') + '</ul>';
          chips.parentNode.appendChild(div);
          blocks.push(div);
        });
      }
      apply(code);
    });
    var active = chips.querySelector('.chip.on');
    if (active) apply(active.dataset.code);
  }

  function loadCountry(code) {
    return get('/api/gt/' + code).then(function (x) { return parseGT(x, code, code); }).catch(function () { return []; });
  }

  function loadEgypt() {
    return get('/api/gt/EG').then(function (x) { state.egypt = parseGT(x, 'EG', 'مصر'); }).catch(function () {});
  }
  function loadArab() {
    return Promise.all(['SA', 'AE', 'KW', 'QA'].map(function (code) {
      return loadCountry(code).then(function (l) { if (l.length) state.arab[code] = l; });
    }));
  }
  function loadWorld() {
    return Promise.all(WORLD.map(function (c) {
      return get('/api/gt/' + c.code).then(function (x) { state.world[c.code] = parseGT(x, c.code, c.name); }).catch(function () {});
    }));
  }
  function loadNews() {
    // الأخبار الجاهزة للنشر (تفسير + صورة عدّت الفحص) بتيجي من /api/feed،
    // وهو نفس مصدر السيرفر. مسارات /api/news/* كانت بروكسي Netlify ومش موجودة على Vercel.
    return get('/api/feed').then(function (x) {
      var d = JSON.parse(x);
      state.news = (d.news || []).filter(function (n) { return n && n.title && n.art; }).map(function (n) {
        return { id: n.id, title: n.title, url: n.url, source: n.source, publishedAt: n.publishedAt, summary: clip(n.art, 150) };
      });
    }).catch(function () {});
  }
  function loadGames() {
    return Promise.all(GAMENEWS.map(function (s) {
      return get('/api/games/' + s.id).then(function (x) { return parseFeed(x, s.name); }).catch(function () { return []; });
    })).then(function (lists) {
      state.gameNews = [].concat.apply([], lists).sort(function (a, b) { return (b.publishedAt || 0) - (a.publishedAt || 0); });
    });
  }
  function loadSteam() {
    return get('/api/steam').then(function (t) {
      var ranks = (JSON.parse(t).response.ranks || []).slice(0, 28);
      return Promise.all(ranks.map(function (r) {
        return get('/api/app/' + r.appid).then(function (x) {
          var d = JSON.parse(x)[r.appid];
          var info = d && d.data;
          if (!info || info.type !== 'game' || !info.name || /wallpaper engine|steam ?vr|soundpad|lossless scaling/i.test(info.name)) return null;
          return { title: info.name, players: r.peak_in_game || 0, image: info.header_image || '', url: 'https://store.steampowered.com/app/' + r.appid };
        }).catch(function () { return null; });
      })).then(function (rows) {
        state.games = rows.filter(Boolean).sort(function (a, b) { return b.players - a.players; }).slice(0, 20)
          .map(function (g, i) { return Object.assign({}, g, { rank: i + 1 }); });
      });
    }).catch(function () {});
  }
  function loadWiki() {
    var d = new Date(Date.now() - 864e5);
    var day = d.getUTCFullYear() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0');
    return fetch('https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ar.wikipedia/all-access/' + day)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var arts = (j.items[0].articles || []).filter(function (a) {
          var t = decodeURIComponent(a.article).replace(/_/g, ' ');
          return !/^(الصفحة الرئيس|الرئيسية|Main Page)/i.test(t) && t.indexOf(':') < 0;
        }).slice(0, 12);
        state.wiki = arts.map(function (a) {
          var t = decodeURIComponent(a.article).replace(/_/g, ' ');
          return { title: t, views: a.views, url: 'https://ar.wikipedia.org/wiki/' + encodeURIComponent(t.replace(/ /g, '_')), image: '' };
        });
      }).catch(function () {});
  }

  // تحديث أول ما الصفحة تفتح
  Promise.all([loadEgypt(), loadArab(), loadNews(), loadGames()]).then(draw).then(function () {
    Promise.all([loadWorld(), loadSteam(), loadWiki()]).then(draw);
  }).catch(function () {});
})();
