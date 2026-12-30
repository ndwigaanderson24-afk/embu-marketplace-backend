// server.js
// Entry point. Run with `npm start` (or `npm run dev` for auto-reload).

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');
const http = require('http');

const pool = require('./db');

const authRoutes = require('./routes/authRoutes');
const productRoutes = require('./routes/productRoutes');
const orderRoutes = require('./routes/orderRoutes');
const cartRoutes = require('./routes/cartRoutes');
const adminRoutes = require('./routes/adminRoutes');
const withdrawalRoutes = require('./routes/withdrawalRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const intasendRoutes = require('./routes/intasendRoutes');
const productVariantRoutes = require('./routes/productVariantRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const shopstreamRoutes = require('./routes/shopstreamRoutes');
const { videoRoutes, adminVideoRoutes } = require('./routes/shopstreamVideoRoutes');
const { requestRoutes, adminRequestRoutes } = require('./routes/productRequestRoutes');
const sellerRoutes = require('./routes/sellerRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const wholesaleQuoteRoutes = require('./routes/wholesaleQuoteRoutes');
const statusRoutes = require('./routes/statusRoutes');

const app = express();

app.use(helmet());
// Accepts requests from local dev addresses (localhost, 127.0.0.1, LAN IPs)
// AND from the live Netlify frontend. Add any future custom domain to
// allowedOrigins below if you attach one to Netlify later.
const allowedOriginPattern = /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3})(:\d+)?$/;
const allowedOrigins = [
  'https://comfy-pudding-4cf9eb.netlify.app',
  'https://kenlynk.com',
  'https://www.kenlynk.com'
];
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOriginPattern.test(origin) || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
// Raised from 2mb - a product with up to 30 compressed photos (plus a
// full description, wholesale tiers, etc) can comfortably exceed 2mb as
// a single JSON request. 20mb gives real headroom without being
// unreasonably large for a small server.
app.use(express.json({ limit: '40mb' })); // raised for ShopStream video uploads (base64 30s clips can reach ~34MB)
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, max: 300 }));
app.use('/api/auth/', rateLimit({
  // Temporarily raised from 20 to 100 while actively testing/developing.
  // Tighten this back down to a lower number (e.g. 20) before real users
  // are on the site, to keep the brute-force protection meaningful.
  windowMs: 15 * 60 * 1000, max: 100,
  message: { success: false, message: 'Too many attempts. Please try again later.' }
}));

// Serve uploaded documents/product images, e.g. GET /uploads/products/169999-abc.jpg
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/api/health', (req, res) => res.json({ success: true, message: 'Embu Marketplace API is running.' }));

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/withdrawals', withdrawalRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/intasend', intasendRoutes);
app.use('/api', productVariantRoutes);
app.use('/api', categoryRoutes);
app.use('/api/shopstream', shopstreamRoutes);
app.use('/api/shopstream-videos', videoRoutes);
app.use('/api/admin/shopstream-videos', adminVideoRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/admin/requests', adminRequestRoutes);
app.use('/api/sellers', sellerRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/wholesale-quotes', wholesaleQuoteRoutes);
app.use('/api/status', statusRoutes);
app.use('/api/admin-backup', require('./routes/adminBackupRoutes'));                                      
app.use('/api/google-feed', require('./routes/googleFeedRoutes'));
app.use('/api/instagram-posts', require('./routes/instagramRoutes'));


// 404
app.use((req, res) => res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` }));

// Global error handler
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  if (process.env.NODE_ENV !== 'production') console.error(err.stack);
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with this value already exists.' });
  res.status(err.statusCode || 500).json({ success: false, message: err.message || 'Internal server error.' });
});

const PORT = process.env.PORT || 5000;

// A plain http server wrapping the Express app - needed so the
// WebSocket server (real-time order status updates) can attach to the
// exact same connection/port Express is already using, rather than
// needing a second port Render would have to expose separately.
const httpServer = http.createServer(app);

(async () => {
  await pool.testConnection();
    await require('./models/status').ensureTable();

  httpServer.listen(PORT, () => {
    console.log(`🚀 Embu Marketplace API running on http://localhost:${PORT}`);
    console.log(`   Health check: http://localhost:${PORT}/api/health`);
  });

  const websocket = require('./utils/websocket');
  websocket.init(httpServer);

  // Safety net for abandoned checkouts: an order sitting in "Pending
  // Payment" for more than 30 minutes almost certainly means the
  // customer closed the tab or the M-Pesa prompt was never completed -
  // this releases the stock it was reserving and marks it Cancelled.
  // Runs every 5 minutes. Relying on this instead of ONLY the IntaSend
  // webhook matters because a webhook can occasionally be missed or
  // never arrive at all.
  const Order = require('./models/order');
  setInterval(async () => {
    try {
      const result = await Order.releaseStalePendingOrders(30);
      if (result.released > 0) {
        console.log(`🧹 Released ${result.released} stale pending order(s).`);
      }
    } catch (err) {
      console.error('Stale order cleanup failed:', err.message);
    }
  }, 5 * 60 * 1000);
})();

module.exports = app;
