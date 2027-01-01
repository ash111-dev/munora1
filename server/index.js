const express = require('express');
const os = require('os');
const path = require('path');
const { initDb, DB_PATH, IS_CLOUD } = require('./db');
const { seedIfEmpty } = require('./seed');
const { startMessageCleanup } = require('./retention');
const { requireAuth } = require('./auth');
const { addClient, removeClient, broadcast, getOnlineUserIds } = require('./events');

const authRoutes = require('./routes/auth.routes');
const committeeRoutes = require('./routes/committee.routes');
const adminRoutes = require('./routes/admin.routes');
const messagingRoutes = require('./routes/messaging.routes');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

function getLocalLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

async function start() {
  await initDb();
  await seedIfEmpty();
  startMessageCleanup();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      app: 'Munora',
      db_mode: IS_CLOUD ? 'turso-cloud' : 'sqlite-local'
    });
  });

  // Server-Sent Events live stream (with X-Accel-Buffering: no for Render/Nginx proxies)
  app.get('/api/stream', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders && res.flushHeaders();

    const client = addClient(res, req.user);
    res.write(`event: connected\ndata: ${JSON.stringify({ user_id: req.user.id })}\n\n`);
    broadcast('presence', { online_user_ids: getOnlineUserIds() });

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch (_) {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      removeClient(client);
      broadcast('presence', { online_user_ids: getOnlineUserIds() });
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/committees', committeeRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/messaging', messagingRoutes);

  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir, { extensions: ['html'] }));

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API route not found.' });
    }
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((err, req, res, _next) => {
    console.error('Server error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });

  app.listen(PORT, HOST, () => {
    console.log('');
    console.log('====================================================');
    console.log('  Munora Server is running');
    console.log('====================================================');
    console.log(`  Database : ${IS_CLOUD ? 'Turso Cloud (' + DB_PATH + ')' : DB_PATH}`);
    console.log(`  Desktop  : http://localhost:${PORT}`);
    if (!IS_CLOUD) {
      for (const url of getLocalLanUrls(PORT)) {
        console.log(`  Mobile   : ${url}  (same Wi-Fi network)`);
      }
    }
    console.log('====================================================');
    console.log('');
  });
}

start().catch((err) => {
  console.error('Failed to start Munora server:', err);
  process.exit(1);
});
