'use strict';
// دورة واحدة من سطر الأوامر: بتحمّل الحالة من ريبو البيانات، بتعمل دورة كاملة،
// بتنشر الأرشيف والفيد لريبو الكود، وبتخرج. مكتوبة عشان تتنادى من GitHub Actions.
const store = require('./store');
const summary = require('./summary');
const engine = require('./engine');
const publisher = require('./publisher');

(async () => {
  const t0 = Date.now();
  try { await store.hydrate(); } catch (e) { console.warn('[cycle] hydrate: ' + e.message); }
  try { await summary.loadArchive(); } catch (e) { console.warn('[cycle] archive: ' + e.message); }
  const state = { data: null, at: 0, error: null, refreshing: false };
  await engine.runCycle(state, { noPublish: true });
  const data = state.data;
  if (!data) {
    console.error('[cycle] failed: ' + (state.error || 'no data'));
    process.exit(1);
  }
  let pub = null;
  try { pub = await publisher.publish(data); } catch (e) { console.error('[cycle] publish: ' + e.message); }
  const counts = {
    egypt: (data.egypt || []).length,
    arab: (data.arab || []).length,
    news: (data.news || []).length,
    world: (data.world || []).length,
    wiki: (data.wiki || []).length,
  };
  console.log('[cycle] ok in ' + (Date.now() - t0) + 'ms ' + JSON.stringify({ counts, publish: pub }));
  process.exit(0);
})().catch((e) => { console.error('[cycle] crashed: ' + ((e && e.message) || e)); process.exit(1); });
