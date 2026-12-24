// controllers/statusController.js
// Status posts (24-hour offers). Anyone can view; only an admin can post
// or delete - sellers can be allowed later by adding requireActiveSeller
// to the routes (see routes/statusRoutes.js).

const pool = require('../db');
const Status = require('../models/status');
const { sendSuccess, sendError } = require('../helpers');
const { uploadBufferToCloudinary } = require('../cloudinaryUpload');

// GET /api/status  (public) - posts that are still within their 24 hours.
exports.getActive = async (req, res) => {
  const statuses = await Status.findActive();
  return sendSuccess(res, 200, 'Status posts retrieved.', { statuses });
};

// POST /api/status/:id/view  (public) - counts one view. The app calls
// this once per post per visit. Quietly ignores expired/missing posts.
exports.addView = async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return sendError(res, 400, 'Invalid id.');
  await Status.addView(id);
  return sendSuccess(res, 200, 'Counted.', {});
};

// POST /api/status/admin  (admin, multipart: field "media" + caption + product_id)
exports.adminCreate = async (req, res) => {
  if (!req.file) return sendError(res, 400, 'Please choose a photo or a video.');

  const isVideo = req.file.mimetype.startsWith('video/');
  const isImage = req.file.mimetype.startsWith('image/');
  if (!isVideo && !isImage) return sendError(res, 400, 'Only photos and videos are allowed.');

  const caption = String(req.body.caption || '').trim().slice(0, 300);

  // Optional "Shop now" link to one of your products.
  let productId = null;
  if (req.body.product_id !== undefined && String(req.body.product_id).trim() !== '') {
    productId = parseInt(req.body.product_id, 10);
    if (!productId || productId < 1) return sendError(res, 400, 'Product number is not valid.');
    const [rows] = await pool.query('SELECT id FROM products WHERE id = ?', [productId]);
    if (!rows.length) return sendError(res, 400, `There is no product with number ${productId}.`);
  }

  let url;
  try {
    url = await uploadBufferToCloudinary(req.file.buffer, 'kenlynk/status', isVideo ? 'video' : 'image');
  } catch (err) {
    return sendError(res, 500, 'Upload failed: ' + err.message);
  }

  const id = await Status.create({
    mediaUrl: url,
    mediaType: isVideo ? 'video' : 'image',
    caption,
    productId,
    authorName: 'KenLynk'
  });

  Status.purgeOld().catch(() => {});
  return sendSuccess(res, 201, 'Status posted. It will stay up for 24 hours.', { id, media_url: url });
};

// GET /api/status/admin/all  (admin) - last 7 days, with view counts.
exports.adminList = async (req, res) => {
  const statuses = await Status.findRecentForAdmin();
  return sendSuccess(res, 200, 'Status posts retrieved.', { statuses });
};

// DELETE /api/status/admin/:id  (admin)
exports.adminDelete = async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return sendError(res, 400, 'Invalid id.');
  const removed = await Status.remove(id);
  if (!removed) return sendError(res, 404, 'Status not found.');
  return sendSuccess(res, 200, 'Status removed.', {});
};
