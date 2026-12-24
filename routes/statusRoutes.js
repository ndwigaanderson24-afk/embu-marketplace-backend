// routes/statusRoutes.js
// Mounted at /api/status in server.js.
const express = require('express');
const multer = require('multer');
const router = express.Router();
const sc = require('../controllers/statusController');
const { protect, requireAdmin } = require('../middleware/auth');

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// One file, kept in memory just long enough to pass it to Cloudinary -
// the same approach the product video upload already uses.
const statusUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024 }, // 40MB: a 30-second phone video fits comfortably
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) return cb(null, true);
    cb(new Error('Only photos and videos are allowed.'));
  }
});

// Public
router.get('/', wrap(sc.getActive));

// Admin (registered BEFORE "/:id/view" so "admin" is never mistaken for an id)
router.get('/admin/all', protect, requireAdmin, wrap(sc.adminList));
router.post('/admin', protect, requireAdmin, statusUpload.single('media'), wrap(sc.adminCreate));
router.delete('/admin/:id', protect, requireAdmin, wrap(sc.adminDelete));

router.post('/:id/view', wrap(sc.addView));

module.exports = router;
