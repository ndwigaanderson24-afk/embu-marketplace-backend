// models/status.js
// "Status" posts: a short photo/video offer that disappears 24 hours after
// it is posted (like WhatsApp Status). Expiry is decided inside MySQL using
// its own NOW(), never by comparing dates in JavaScript, so a post can
// never be shown after it should have vanished, whatever timezone the
// server or the phone is in. Nothing needs a scheduled clean-up job: an
// expired row is simply never returned.

const pool = require('../db');

const STATUS_LIFETIME_HOURS = 24;

const Status = {
  // Creates the table the first time the server starts. Safe to run on
  // every start - "IF NOT EXISTS" does nothing once the table is there.
  async ensureTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS statuses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        media_url VARCHAR(600) NOT NULL,
        media_type VARCHAR(10) NOT NULL,
        caption VARCHAR(300) NULL,
        product_id INT NULL,
        author_name VARCHAR(100) NOT NULL DEFAULT 'KenLynk',
        view_count INT NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        INDEX idx_statuses_expires (expires_at)
      )
    `);
  },

  async create({ mediaUrl, mediaType, caption, productId, authorName }) {
    const [result] = await pool.query(
      `INSERT INTO statuses (media_url, media_type, caption, product_id, author_name, expires_at)
       VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
      [mediaUrl, mediaType, caption || null, productId || null, authorName || 'KenLynk', STATUS_LIFETIME_HOURS]
    );
    return result.insertId;
  },

  // What the public sees: only posts that have not expired, newest first.
  // minutes_ago / seconds_left are worked out by MySQL itself.
  async findActive() {
    const [rows] = await pool.query(
      `SELECT id, media_url, media_type, caption, product_id, author_name, view_count,
              TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS minutes_ago,
              TIMESTAMPDIFF(SECOND, NOW(), expires_at) AS seconds_left
         FROM statuses
        WHERE expires_at > NOW()
        ORDER BY created_at DESC, id DESC
        LIMIT 30`
    );
    return rows;
  },

  // Admin view: everything from the last 7 days, including expired posts,
  // so you can see how each one performed.
  async findRecentForAdmin() {
    const [rows] = await pool.query(
      `SELECT id, media_url, media_type, caption, product_id, author_name, view_count,
              TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS minutes_ago,
              TIMESTAMPDIFF(SECOND, NOW(), expires_at) AS seconds_left,
              (expires_at > NOW()) AS is_active
         FROM statuses
        WHERE created_at > NOW() - INTERVAL 7 DAY
        ORDER BY created_at DESC, id DESC
        LIMIT 100`
    );
    return rows;
  },

  async addView(id) {
    const [result] = await pool.query(
      'UPDATE statuses SET view_count = view_count + 1 WHERE id = ? AND expires_at > NOW()',
      [id]
    );
    return result.affectedRows > 0;
  },

  async remove(id) {
    const [result] = await pool.query('DELETE FROM statuses WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  // Tidies old rows (more than 2 days past expiry). Called now and then
  // when an admin posts - not required for correctness.
  async purgeOld() {
    await pool.query('DELETE FROM statuses WHERE expires_at < NOW() - INTERVAL 2 DAY');
  }
};

module.exports = Status;
