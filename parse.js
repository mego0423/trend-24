'use strict';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => (ENT[name.toLowerCase()] !== undefined ? ENT[name.toLowerCase()] : m));
}
function safeChar(n) { try { return String.fromCodePoint(n); } catch { return ''; } }

function clean(s) {
  if (!s) return '';
  let out = String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  out = out.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i');
  const m = block.match(re);
  return m ? clean(m[1]) : '';
}
function attr(block, name, attrName) {
  const re = new RegExp('<' + name + '\\s[^>]*' + attrName + '=["\']([^"\']+)["\']', 'i');
  const m = block.match(re);
  return m ? decodeEntities(m[1]) : '';
}
function blocks(xml, name) {
  const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'gi');
  const out = []; let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

function parseDate(s) {
  if (!s) return 0;
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
}

// RSS 2.0 / Atom feed -> [{title, link, publishedAt, source, image, summary}]
function parseFeed(xml) {
  const isAtom = /<feed[\s>]/i.test(xml.slice(0, 2000));
  const list = isAtom ? blocks(xml, 'entry') : blocks(xml, 'item');
  return list.map((b) => {
    let link = tag(b, 'link');
    if (!link && isAtom) {
      const href = b.match(/<link\s[^>]*href=["']([^"']+)["']/i);
      link = href ? decodeEntities(href[1]) : '';
    }
    if (!link) link = tag(b, 'guid');
    const image =
      attr(b, 'media:thumbnail', 'url') ||
      attr(b, 'media:content', 'url') ||
      attr(b, 'enclosure', 'url') ||
      tag(b, 'ht:picture') ||
      '';
    return {
      title: tag(b, 'title'),
      link,
      publishedAt: parseDate(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')),
      source: tag(b, 'source') || '',
      image,
      summary: tag(b, 'description') || tag(b, 'summary') || '',
      raw: b,
    };
  }).filter((it) => it.title && it.link);
}

module.exports = { parseFeed, blocks, tag, attr, clean, decodeEntities, parseDate };
