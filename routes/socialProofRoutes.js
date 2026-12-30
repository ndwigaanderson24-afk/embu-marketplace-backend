// routes/socialProofRoutes.js
// Real customer feedback and "recently delivered" items that the admin adds by hand,
// for customers who bought on WhatsApp, by phone or in person (so they have no website order).
//   GET    /api/social-proof            public  -> { reviews:[...], delivered:[...] }
//   GET    /api/social-proof/image/:id  public  -> the screenshot/photo, if one was added
//   POST   /api/social-proof            admin   -> add one (must confirm the customer is real + agreed)
//   DELETE /api/social-proof/:id        admin   -> remove one
// Only a first name + area is stored. Never a phone number or full name.

const express = require('express');
const pool = require('../db');
const { protect, requireAdmin } = require('../middleware/auth');

const router = express.Router();
let ready = false;

async function ensureTable() {
  if (ready) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS social_proof (
      id INT AUTO_INCREMENT PRIMARY KEY,
      kind VARCHAR(12) NOT NULL,
      customer_name VARCHAR(60) NULL,
      area VARCHAR(80) NULL,
      product_name VARCHAR(160) NULL,
      product_id INT NULL,
      rating TINYINT NULL,
      comment VARCHAR(600) NULL,
      source VARCHAR(30) NULL,
      photo MEDIUMTEXT NULL,
      happened_on DATE NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
  ready = true;
}

const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001F<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const isPhoto = (v) => typeof v === 'string' && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(v) && v.length < 700000;

router.get('/', async (req, res) => {
  try {
    await ensureTable();
    const [rev] = await pool.query(
      `SELECT id, customer_name, area, product_name, product_id, rating, comment, source,
              (photo IS NOT NULL AND photo <> '') AS has_photo, COALESCE(happened_on, DATE(created_at)) AS on_date
       FROM social_proof WHERE kind='review' ORDER BY id DESC LIMIT 20`);
    const [del] = await pool.query(
      `SELECT id, customer_name, area, product_name, product_id,
              (photo IS NOT NULL AND photo <> '') AS has_photo, COALESCE(happened_on, DATE(created_at)) AS on_date
       FROM social_proof WHERE kind='delivered' ORDER BY COALESCE(happened_on, DATE(created_at)) DESC, id DESC LIMIT 15`);
    res.set('Cache-Control', 'no-store');
    res.json({ reviews: rev, delivered: del });
  } catch (e) {
    console.error('social-proof list', e.message);
    res.status(500).json({ message: 'Could not load' });
  }
});

router.get('/image/:id', async (req, res) => {
  try {
    await ensureTable();
    const [rows] = await pool.query('SELECT photo FROM social_proof WHERE id = ?', [req.params.id]);
    const m = rows[0] && String(rows[0].photo || '').match(/^data:(image\/[a-z+]+);base64,(.+)$/is);
    if (!m) return res.status(404).end();
    res.set('Content-Type', m[1]);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(m[2], 'base64'));
  } catch (e) { res.status(500).end(); }
});

router.post('/', protect, requireAdmin, async (req, res) => {
  try {
    await ensureTable();
    const b = req.body || {};
    if (b.consent !== true) return res.status(400).json({ message: 'Please confirm this is a real customer who agreed to be shown.' });
    const kind = b.kind === 'delivered' ? 'delivered' : 'review';
    const name = clean(b.name, 60), area = clean(b.area, 80), product = clean(b.product_name, 160);
    if (!product) return res.status(400).json({ message: 'Product name is required' });
    let rating = null, comment = null;
    if (kind === 'review') {
      rating = Math.round(Number(b.rating));
      if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ message: 'Choose 1 to 5 stars' });
      comment = clean(b.comment, 600);
      if (!comment) return res.status(400).json({ message: "Write what the customer said" });
      if (!name) return res.status(400).json({ message: "Customer's first name is required" });
    }
    const photo = isPhoto(b.photo) ? b.photo : null;
    if (b.photo && !photo) return res.status(400).json({ message: 'Photo is too big or not a picture. Try a smaller one.' });
    const on = /^\d{4}-\d{2}-\d{2}$/.test(b.happened_on || '') ? b.happened_on : null;
    const pid = Number.isInteger(Number(b.product_id)) && Number(b.product_id) > 0 ? Number(b.product_id) : null;
    const [r] = await pool.query(
      `INSERT INTO social_proof (kind, customer_name, area, product_name, product_id, rating, comment, source, photo, happened_on)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [kind, name || null, area || null, product, pid, rating, comment, clean(b.source, 30) || null, photo, on]);
    res.json({ id: r.insertId });
  } catch (e) {
    console.error('social-proof add', e.message);
    res.status(500).json({ message: 'Could not save' });
  }
});

router.delete('/:id', protect, requireAdmin, async (req, res) => {
  try {
    await ensureTable();
    await pool.query('DELETE FROM social_proof WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ message: 'Could not delete' }); }
});

module.exports = router;
