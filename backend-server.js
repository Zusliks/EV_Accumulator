// backend/src/server.js
// Core Express + Socket.io server with +EV engine, databases, caching

const express = require('express');
const { createServer } = require('http');
const { Server: SocketServer } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
const httpServer = createServer(app);
const io = new SocketServer(httpServer, {
  cors: {
    origin: process.env.REACT_APP_API_URL || 'http://localhost:3000',
    methods: ['GET', 'POST']
  }
});

// Import services
const { initDatabase } = require('./services/database');
const { initRedis } = require('./services/cache');
const { initOddsPoller } = require('./services/oddsService');
const { initEVEngine } = require('./services/evService');
const apiRoutes = require('./routes/api');

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests from this IP'
});
app.use('/api/', limiter);

// ============================================
// INITIALIZATION
// ============================================

let db, redis;

async function initialize() {
  try {
    console.log('[INIT] Starting +EV Accumulator Engine...');

    // Initialize databases
    db = await initDatabase();
    console.log('[DB] PostgreSQL + MongoDB connected');

    redis = await initRedis();
    console.log('[CACHE] Redis cache initialized');

    // Initialize services
    initEVEngine(db, redis);
    console.log('[ENGINE] EV calculation engine loaded');

    initOddsPoller(io, db, redis);
    console.log('[ODDS] Odds polling service started');

    // Setup API routes
    app.use('/api', apiRoutes(db, redis, io));

    // Health check endpoint
    app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        services: {
          postgres: db.pool ? 'connected' : 'disconnected',
          mongodb: db.mongoose ? 'connected' : 'disconnected',
          redis: redis ? 'connected' : 'disconnected'
        }
      });
    });

    // 404 handler
    app.use((req, res) => {
      res.status(404).json({ error: 'Not Found' });
    });

    // Error handler
    app.use((err, req, res, next) => {
      console.error('[ERROR]', err);
      res.status(500).json({ error: err.message || 'Internal Server Error' });
    });

    // ============================================
    // WEBSOCKET HANDLERS
    // ============================================

    io.on('connection', (socket) => {
      console.log(`[WS] Client connected: ${socket.id}`);

      socket.on('subscribe:odds', () => {
        socket.join('odds-feed');
        console.log(`[WS] Client subscribed to odds: ${socket.id}`);
      });

      socket.on('subscribe:ev-scanner', () => {
        socket.join('ev-scanner');
        console.log(`[WS] Client subscribed to EV scanner: ${socket.id}`);
      });

      socket.on('subscribe:accumulator', (legCount) => {
        socket.join(`accumulator-${legCount}`);
        console.log(`[WS] Client subscribed to accumulator: ${socket.id}`);
      });

      socket.on('disconnect', () => {
        console.log(`[WS] Client disconnected: ${socket.id}`);
      });
    });

    // ============================================
    // START SERVER
    // ============================================

    const PORT = process.env.PORT || 3001;
    httpServer.listen(PORT, () => {
      console.log(`\n⚡ +EV Accumulator Engine running on http://localhost:${PORT}`);
      console.log(`📊 Dashboard: http://localhost:3000`);
      console.log(`🔌 API: http://localhost:${PORT}/api`);
      console.log(`🎮 WebSocket: ws://localhost:${PORT}`);
      console.log('\n[CONFIG]');
      console.log(`  Bank: €${process.env.BANKROLL || 100}`);
      console.log(`  Kelly: ${(parseFloat(process.env.KELLY_FRACTION || 0.1) * 100).toFixed(0)}%`);
      console.log(`  Min EV: ${process.env.MIN_EV_THRESHOLD || 3.0}%`);
      console.log(`  Max Legs: 4\n`);
    });

  } catch (err) {
    console.error('[FATAL]', err);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('[SHUTDOWN] SIGTERM received, closing gracefully...');
  httpServer.close(async () => {
    if (db?.pool) await db.pool.end();
    if (db?.mongoose) await db.mongoose.disconnect();
    if (redis) await redis.quit();
    process.exit(0);
  });
});

initialize();

module.exports = { app, io, db, redis };
