// routes/googleFeedRoutes.js
// Public product feed for Google Merchant Center (read-only).
//   GET /api/google-feed   -> RSS 2.0 XML with g: product fields
// Google fetches this link on a schedule, so prices and stock stay current.

const express = require('express');
const pool = require('../db');

const router = express.Router();
const SITE = 'https://kenlynk.com';
const API = process.env.PUBLIC_API_URL || 'https://embu-marketplace-backend.onrender.com';

const isHttp = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
const isData = (u) => typeof u === 'string' && /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(u);
const imgUrl = (id, n) => `${API}/api/google-feed/image/${encodeURIComponent(id)}/${n}.jpg`;

// Turn a stored photo (web link OR base64 text) into a link Google can open.
function photoLink(value, id, n) {
  if (isHttp(value)) return value;
  if (isData(value)) return imgUrl(id, n);
  return null;
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const plain = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

let cache = { at: 0, xml: '' };

router.get('/', async (req, res) => {
  try {
    if (req.query.debug !== '1' && cache.xml && Date.now() - cache.at < 15 * 60 * 1000) {
      res.set('Content-Type', 'application/xml; charset=utf-8');
      return res.send(cache.xml);
    }
    const [rows] = await pool.query('SELECT * FROM products');
    const items = [];
    const skipped = [];
    const debug = req.query.debug === '1';
    for (const p of rows) {
      const skip = (why) => { skipped.push({ id: p.id, name: p.name, why }); };
      // hide anything that is not live
      if (p.is_active === 0 || p.active === 0 || p.is_deleted === 1 || p.deleted === 1) { skip('inactive or deleted'); continue; }
      if (p.status && /^(pending|rejected|inactive|deleted|draft)$/i.test(String(p.status))) { skip('status: ' + p.status); continue; }
      if (p.approved === 0 || p.is_approved === 0) { skip('not approved'); continue; }

      const price = Number(p.price);
      let imgs = [];
      try { imgs = p.images_json ? JSON.parse(p.images_json) : []; } catch (e) { imgs = []; }
      if (!Array.isArray(imgs)) imgs = [];
      // index 0 = main image field, 1.. = entries of images_json
      const all = [p.image].concat(imgs);
      const links = all.map((v, i) => photoLink(v, p.id, i)).filter(Boolean);
      const image = links[0] || null;
      if (!p.name) { skip('no name'); continue; }
      if (!(price > 0)) { skip('price is 0 or missing (price=' + p.price + ')'); continue; }
      if (!image) {
        const peek = (v) => (v == null ? 'null' : typeof v + ':' + String(v).slice(0, 70));
        skip('no usable photo | image=' + peek(p.image) + ' | images_json=' + peek(p.images_json));
        continue;
      }

      const desc = plain(p.description) || p.name;
      const stock = Number(p.stock);
      let extra = '';
      if (p.original_price && Number(p.original_price) > price) {
        // regular price + sale price
        extra = `<g:price>${Number(p.original_price).toFixed(2)} KES</g:price><g:sale_price>${price.toFixed(2)} KES</g:sale_price>`;
      } else {
        extra = `<g:price>${price.toFixed(2)} KES</g:price>`;
      }
      let more = '';
      links.slice(1, 6).filter((u) => u !== image).forEach((u) => { more += `<g:additional_image_link>${esc(u)}</g:additional_image_link>`; });

      items.push(
        '<item>' +
        `<g:id>${esc(p.id)}</g:id>` +
        `<title>${esc(String(p.name).slice(0, 150))}</title>` +
        `<description>${esc(desc.slice(0, 4900))}</description>` +
        `<link>${SITE}/?product=${encodeURIComponent(p.id)}</link>` +
        `<g:image_link>${esc(image)}</g:image_link>` + more +
        `<g:availability>${stock > 0 ? 'in_stock' : 'out_of_stock'}</g:availability>` +
        extra +
        '<g:condition>new</g:condition>' +
        `<g:brand>${esc(p.brand || 'KenLynk')}</g:brand>` +
        '<g:identifier_exists>no</g:identifier_exists>' +
        (p.category ? `<g:product_type>${esc(p.category)}</g:product_type>` : '') +
        '</item>'
      );
    }
    const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>' +
      '<title>KenLynk Marketplace</title>' +
      `<link>${SITE}</link><description>Products on KenLynk</description>` +
      items.join('') + '</channel></rss>';
    if (debug) {
      return res.json({ total_in_database: rows.length, in_feed: items.length, skipped });
    }
    cache = { at: Date.now(), xml };
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  } catch (err) {
    console.error('google-feed error:', err.message);
    res.status(500).send('Feed unavailable');
  }
});

// Serves a photo that is stored as base64 text in the database as a real image.
//   GET /api/google-feed/image/:id/:n.jpg   (n = 0 main image, 1.. = extra images)
router.get('/image/:id/:n.jpg', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT image, images_json FROM products WHERE id = ? LIMIT 1', [req.params.id]);
    if (!rows.length) return res.status(404).end();
    const p = rows[0];
    let imgs = [];
    try { imgs = p.images_json ? JSON.parse(p.images_json) : []; } catch (e) { imgs = []; }
    const value = [p.image].concat(Array.isArray(imgs) ? imgs : [])[Number(req.params.n)];
    const m = typeof value === 'string' && value.match(/^data:(image\/[a-z+.-]+);base64,(.*)$/is);
    if (!m) return res.status(404).end();
    const buf = Buffer.from(m[2], 'base64');
    res.set('Content-Type', m[1]);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    console.error('google-feed image error:', err.message);
    res.status(500).end();
  }
});

module.exports = router;
