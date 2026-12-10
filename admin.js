'use strict';
const { CSS, esc, itemKey } = require('./render');

const EXTRA = `
:root{--bg:#0b1016;--bg2:#111823;--card:#141b25;--line:#28323f;--txt:#eaf0f7;--dim:#a6b6c8;--hot:#ff4d4f;--hot2:#ff9f43}
body{background:var(--bg);color:var(--txt)}
header.top{background:var(--card);border-bottom:1px solid var(--line)}
header.top .brand,header.top .brand span{color:var(--txt)}
header.top .live{color:var(--dim)}
.acard h2{color:var(--txt)}
.acard p.hint,details summary{color:var(--dim)}
.admin{padding:16px 0 60px}
.acard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:14px}
.acard h2{margin:0 0 10px;font-size:16px}
.acard p.hint{margin:0 0 10px;font-size:12.5px;color:var(--dim)}
.rowx{display:flex;align-items:center;gap:8px;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line);font-size:14px}
.rowx:last-child{border-bottom:0}
.rowx span.t{flex:1;line-height:1.4}
button,.btn{font-family:inherit;font-size:13px;cursor:pointer;border-radius:10px;border:1px solid var(--line);background:#1a2330;color:#dfe8f3;padding:6px 12px}
button.primary{background:linear-gradient(135deg,var(--hot),var(--hot2));border:0;color:#1a0d08;font-weight:800}
button.danger{color:#ff9a9a;border-color:rgba(255,77,79,.35)}
button.small{padding:3px 9px;font-size:12px}
input[type=number],select{font-family:inherit;font-size:14px;background:#0e141c;border:1px solid var(--line);border-radius:10px;color:var(--txt);padding:9px 11px;max-width:150px}
input[type=color]{width:52px;height:36px;padding:2px;border:1px solid var(--line);border-radius:8px;background:#0e141c}
input[type=text],input[type=password]{font-family:inherit;font-size:14px;background:#0e141c;border:1px solid var(--line);border-radius:10px;color:var(--txt);padding:9px 11px;width:100%}
.form{display:flex;gap:8px;align-items:center;margin-bottom:10px}
.chips2{display:flex;flex-wrap:wrap;gap:6px}
.tag{display:inline-flex;align-items:center;gap:6px;background:#1a2330;border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12.5px}
.tag form{display:inline;margin:0}
.tag button{border:0;background:none;color:#ff9a9a;padding:0;font-size:14px;line-height:1}
label.sw{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--line);font-size:14px}
label.sw:last-of-type{border-bottom:0}
.flash{background:rgba(49,208,127,.12);border:1px solid rgba(49,208,127,.3);color:#9ff0c4;border-radius:10px;padding:8px 12px;font-size:13px;margin-bottom:12px}
.flash.err{background:rgba(255,77,79,.12);border-color:rgba(255,77,79,.3);color:#ffb3b3}
details{margin:10px 0;border:1px solid var(--line);border-radius:12px;padding:8px 12px;background:#0e141c}
summary{cursor:pointer;font-size:14px;font-weight:700}
.stats{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--dim)}
.stats span{border:1px solid var(--line);border-radius:8px;padding:2px 8px}
`;

function shell(title, body) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · ترند ٢٤</title><style>${CSS}${EXTRA}</style></head>
<body><header class="top"><div class="wrap">
<a class="brand" href="/">🔥 ترند ٢٤</a>
<div class="live">لوحة التحكم</div>
</div></header>
<main class="wrap admin">${body}</main></body></html>`;
}

function loginPage(error) {
  return shell('دخول', `
  <div class="acard" style="max-width:420px;margin:24px auto">
    <h2>دخول لوحة التحكم</h2>
    ${error ? `<div class="flash err">${esc(error)}</div>` : ''}
    <form method="post" action="/admin/login">
      <p class="hint">اكتب باسورد الإدارة.</p>
      <input type="password" name="password" placeholder="الباسورد" autofocus autocomplete="current-password">
      <div style="margin-top:12px"><button class="primary" style="width:100%">دخول</button></div>
    </form>
  </div>`);
}

function itemRow(kind, title, action, csrf, btn, cls) {
  return `<div class="rowx"><span class="t">${esc(title)}</span>
    <form method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="${action}">
      <input type="hidden" name="value" value="${esc(itemKey(kind, title))}">
      <button class="small ${cls || ''}">${btn}</button>
    </form></div>`;
}

function dashboard(data, cfg, csrf, flash, error) {
  const S = cfg.sections;
  const secNames = { egypt: 'ترند مصر (المقدمة)', matches: 'مباريات اليوم', arab: 'الخليج والعالم العربي', news: 'أخبار العرب', social: 'ترند السوشيال (إكس)', games: 'الألعاب', wiki: 'الأكثر قراءة على ويكيبيديا', world: 'ترند الأجانب' };

  const labels = new Set();
  (data.egypt || []).forEach((t) => labels.add('ترند ' + t.countryName));
  (data.arab || []).forEach((c) => labels.add('ترند ' + c.name));
  (data.world || []).forEach((c) => labels.add('ترند ' + c.name));
  (data.news || []).forEach((n) => labels.add(n.source));
  (data.social || []).forEach((n) => labels.add(n.source));
  (data.facebook || []).forEach((n) => labels.add(n.source));
  (data.worldNews || []).forEach((n) => labels.add(n.source));
  if ((data.wiki || []).length) labels.add('ويكيبيديا العربية');
  if (data.games && (data.games.top || []).length) labels.add('ستيم');
  ((data.games && data.games.news) || []).forEach((n) => labels.add(n.source));

  const D = Object.assign({ scale: 100, density: 'normal', accent: '#e11d2e', accent2: '#f97316', radius: 16 }, cfg.design || {});
  const sources = cfg.sources || [];
  const words = cfg.blockedWords || [];
  const hidden = cfg.hiddenItems || [];
  const blockedSrc = new Set(cfg.blockedSources || []);

  const list = (title, items, kind, open) => {
    const shown = items.filter((t) => !hidden.includes(itemKey(kind, t)));
    return shown.length ? `<details${open ? ' open' : ''}><summary>${title} (${shown.length})</summary>
    ${shown.slice(0, 60).map((t) => itemRow(kind, t, 'hide_item', csrf, 'إخفاء', 'danger')).join('')}</details>` : '';
  };

  return shell('الإدارة', `
  ${flash ? `<div class="flash">${esc(flash)}</div>` : ''}
  ${error ? `<div class="flash err">${esc(error)}</div>` : ''}
  <div class="acard">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div><h2 style="margin:0">لوحة تحكم الموقع</h2>
      <div class="stats" style="margin-top:6px">
        <span>ترند مصر ${(data.egypt || []).length}</span>
        <span>دول عربية ${(data.arab || []).length}</span>
        <span>أخبار ${(data.news || []).length}</span>
        <span>سوشيال ${(data.social || []).length}</span>
        <span>فيسبوك ${(data.facebook || []).length}</span>
        <span>ويكيبيديا ${(data.wiki || []).length}</span>
        <span>مخفي ${hidden.length}</span>
      </div></div>
      <div style="display:flex;gap:8px">
        <a class="btn" href="/" target="_blank">شوف الموقع</a>
        <form method="post" action="/admin/logout"><button>خروج</button></form>
      </div>
    </div>
  </div>

  <div class="acard">
    <h2>الأقسام اللي تظهر في الموقع</h2>
    <p class="hint">شيل العلامة من أي قسم عشان يختفي من الصفحة العامة.</p>
    <form method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="save_sections">
      ${Object.keys(secNames).map((k) => `<label class="sw"><span>${secNames[k]}</span>
        <input type="checkbox" name="sec_${k}" ${S[k] ? 'checked' : ''} style="width:20px;height:20px"></label>`).join('')}
      <div style="margin-top:12px"><button class="primary">حفظ الأقسام</button></div>
    </form>
  </div>

  <div class="acard">
    <h2>كلمات محجوبة</h2>
    <p class="hint">أي عنوان فيه أي كلمة من دول بيتشال من كل الأقسام أوتوماتيك. فيه فلتر جاهز للمحتوى الجنسي شغال دايمًا، والكلمات دي زيادة عليه.</p>
    <form class="form" method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="add_word">
      <input type="text" name="value" placeholder="مثال: اسم شخص أو كلمة">
      <button class="primary">زوّد</button>
    </form>
    <div class="chips2">
      ${words.length ? words.map((w) => `<span class="tag">${esc(w)}
        <form method="post" action="/admin/action"><input type="hidden" name="csrf" value="${csrf}">
        <input type="hidden" name="action" value="del_word"><input type="hidden" name="value" value="${esc(w)}">
        <button title="مسح">×</button></form></span>`).join('') : '<span class="hint">مفيش كلمات زيادة</span>'}
    </div>
  </div>

  <div class="acard">
    <h2>المصادر</h2>
    <p class="hint">اقفل أي مصدر يختفي من الموقع كله (مثلاً ترند السعودية أو أخبار الجزيرة).</p>
    <div class="chips2">
      ${[...labels].sort().map((l) => `<span class="tag">${esc(l)}
        <form method="post" action="/admin/action"><input type="hidden" name="csrf" value="${csrf}">
        <input type="hidden" name="action" value="toggle_source"><input type="hidden" name="value" value="${esc(l)}">
        <button class="${blockedSrc.has(l) ? '' : 'danger'}" style="font-size:12px">${blockedSrc.has(l) ? 'افتح' : 'اقفل'}</button></form></span>`).join('')}
    </div>
  </div>

  <div class="acard">
    <h2>مصادرك</h2>
    <p class="hint">زوّد أي موقع أو RSS بنفسك. بيتجمع مع الأخبار وبيظهر على الموقع باسمه، وتقدر تقفله أو تشيله في أي وقت.</p>
    <form class="form" method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="add_source">
      <input type="text" name="name" placeholder="اسم المصدر" style="max-width:150px">
      <input type="text" name="url" placeholder="لينك RSS أو صفحة https://...">
      <button class="primary">زوّد</button>
    </form>
    <div class="chips2">
      ${sources.length ? sources.map((x) => `<span class="tag">${esc(x.name || x.url)}
        <form method="post" action="/admin/action"><input type="hidden" name="csrf" value="${csrf}">
        <input type="hidden" name="action" value="del_source"><input type="hidden" name="value" value="${esc(x.url)}">
        <button title="مسح">×</button></form></span>`).join('') : '<span class="hint">مفيش مصادر زيادة</span>'}
    </div>
  </div>

  <div class="acard">
    <h2>شكل الموقع</h2>
    <p class="hint">تحكم في حجم الخط، المسافات وحجم الكروت، والألوان. أي تغيير بيظهر على الموقع العام على طول.</p>
    <form method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="save_design">
      <label class="sw"><span>حجم الخط</span><span style="display:flex;align-items:center;gap:6px"><input type="number" name="scale" min="80" max="140" step="5" value="${esc(D.scale)}"><span class="hint">%</span></span></label>
      <label class="sw"><span>المسافات وحجم الكروت</span>
        <select name="density">
          <option value="compact"${D.density === 'compact' ? ' selected' : ''}>مضغوط</option>
          <option value="normal"${D.density === 'normal' ? ' selected' : ''}>عادي</option>
          <option value="wide"${D.density === 'wide' ? ' selected' : ''}>واسع</option>
        </select></label>
      <label class="sw"><span>لون التمييز</span><input type="color" name="accent" value="${esc(D.accent)}"></label>
      <label class="sw"><span>لون التمييز الثاني</span><input type="color" name="accent2" value="${esc(D.accent2)}"></label>
      <label class="sw"><span>استدارة الحواف</span><span style="display:flex;align-items:center;gap:6px"><input type="number" name="radius" min="0" max="28" step="2" value="${esc(D.radius)}"><span class="hint">px</span></span></label>
      <div style="margin-top:12px"><button class="primary">حفظ الشكل</button></div>
    </form>
  </div>

  <div class="acard">
    <h2>العناصر الظاهرة دلوقت</h2>
    <p class="hint">اضغط إخفاء على أي عنصر عشان يتشال من الموقع نهائي (بيفضل مخفي لحد ما ترجعه).</p>
    ${list('ترند مصر', (data.egypt || []).map((t) => t.title), 'egypt', true)}
    ${(data.arab || []).map((c) => list('ترند ' + c.name, c.trends.map((t) => t.title), 'arab')).join('')}
    ${list('أخبار العرب', (data.news || []).map((n) => n.title), 'news')}
    ${list('ألعاب ستيم', ((data.games && data.games.top) || []).map((g) => g.title), 'game')}
    ${list('أخبار الألعاب', ((data.games && data.games.news) || []).map((n) => n.title), 'gamenews')}
    ${list('ويكيبيديا', (data.wiki || []).map((w) => w.title), 'wiki')}
    ${(data.world || []).map((c) => list('ترند ' + c.name, c.trends.map((t) => t.title), 'world')).join('')}
  </div>

  ${hidden.length ? `<div class="acard">
    <h2>عناصر مخفية (${hidden.length})</h2>
    <p class="hint">ترجعها لأي قسم بالضغط على إرجاع.</p>
    ${hidden.map((k) => `<div class="rowx"><span class="t">${esc(k.split('|').slice(1).join('|'))}</span>
      <form method="post" action="/admin/action"><input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="unhide_item"><input type="hidden" name="value" value="${esc(k)}">
      <button class="small">إرجاع</button></form></div>`).join('')}
  </div>` : ''}

  <div class="acard">
    <h2>تغيير الباسورد</h2>
    <form method="post" action="/admin/action">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="action" value="set_password">
      <div class="form"><input type="password" name="current" placeholder="الباسورد الحالي" autocomplete="current-password"></div>
      <div class="form"><input type="password" name="next" placeholder="الباسورد الجديد (٦ حروف على الأقل)" autocomplete="new-password"></div>
      <button class="primary">غيّر الباسورد</button>
    </form>
  </div>`);
}

module.exports = { loginPage, dashboard };
