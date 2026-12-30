// routes/instagramRoutes.js
// "Latest from Instagram" posts shown on kenlynk.com.
//   GET    /api/instagram-posts        public  - list of post links (newest first)
//   POST   /api/instagram-posts        admin   - body {url}
//   DELETE /api/instagram-posts/:id    admin
// Only stores the public link of a post. The website shows it with Instagram's own embed.

const express = require('express');
const pool = require('../db');
const { protect, requireAdmin } = require('../middleware/auth');

const router = express.Router();
let ready = false;

async function ensureTable() {
  if (ready) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS instagram_posts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      url VARCHAR(300) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
  ready = true;
}

// Accepts instagram.com/p/XXXX, /reel/XXXX or /tv/XXXX and returns a clean link.
function clean(u) {
  const m = String(u || '').trim().match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/i);
  return m ? `https://www.instagram.com/${m[1].toLowerCase()}/${m[2]}/` : null;
}

router.get('/', async (req, res) => {
  try {
    await ensureTable();
    const [rows] = await pool.query('SELECT id, url FROM instagram_posts ORDER BY id DESC LIMIT 12');
    res.set('Cache-Control', 'public, max-age=0, no-store');
    res.json({ posts: rows });
  } catch (e) {
    console.error('instagram list', e.message);
    res.status(500).json({ message: 'Could not load posts' });
  }
});

router.post('/', protect, requireAdmin, async (req, res) => {
  try {
    await ensureTable();
    const url = clean(req.body && req.body.url);
    if (!url) return res.status(400).json({ message: 'That is not an Instagram post link' });
    const [dup] = await pool.query('SELECT id FROM instagram_posts WHERE url = ?', [url]);
    if (dup.length) return res.status(409).json({ message: 'That post is already added' });
    const [r] = await pool.query('INSERT INTO instagram_posts (url) VALUES (?)', [url]);
    res.json({ id: r.insertId, url });
  } catch (e) {
    console.error('instagram add', e.message);
    res.status(500).json({ message: 'Could not save the post' });
  }
});

router.delete('/:id', protect, requireAdmin, async (req, res) => {
  try {
    await ensureTable();
    await pool.query('DELETE FROM instagram_posts WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ message: 'Could not delete' });
  }
});

module.exports = router;
