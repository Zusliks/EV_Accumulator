// backend/src/services/database.js
// PostgreSQL + MongoDB initialization and schema setup

const { Pool } = require('pg');
const mongoose = require('mongoose');

async function initDatabase() {
  try {
    // ============================================
    // PostgreSQL: Transactional data (ACID)
    // ============================================
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });

    pool.on('error', (err) => {
      console.error('[PG ERROR]', err);
    });

    // Test connection
    const client = await pool.connect();
    const result = await client.query('SELECT NOW()');
    console.log('[PG] Connected at', result.rows[0].now);
    client.release();

    // Create tables if not exist
    await createPostgresTables(pool);

    // ============================================
    // MongoDB: Historical data + analytics
    // ============================================
    const mongoUri = process.env.MONGODB_URI;
    await mongoose.connect(mongoUri, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    console.log('[MONGO] Connected');

    // Register schemas
    const Leg = require('../models/Leg');
    const Accumulator = require('../models/Accumulator');
    const BetPlacement = require('../models/BetPlacement');
    const OddsSnapshot = require('../models/OddsSnapshot');

    return {
      pool,
      mongoose,
      models: { Leg, Accumulator, BetPlacement, OddsSnapshot }
    };

  } catch (err) {
    console.error('[DB INIT ERROR]', err);
    throw err;
  }
}

async function createPostgresTables(pool) {
  const sql = `
    -- Odds snapshots (real-time price history)
    CREATE TABLE IF NOT EXISTS odds_snapshots (
      id SERIAL PRIMARY KEY,
      event_id VARCHAR(255) NOT NULL,
      event_key VARCHAR(255) NOT NULL,
      sport_key VARCHAR(100) NOT NULL,
      home_team VARCHAR(255),
      away_team VARCHAR(255),
      market_key VARCHAR(100),
      outcome_name VARCHAR(255),
      bookmaker VARCHAR(100),
      odds DECIMAL(10, 4) NOT NULL,
      sharp_odds DECIMAL(10, 4),
      ev_percent DECIMAL(10, 4),
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      INDEX idx_event_time (event_key, timestamp DESC),
      INDEX idx_sport (sport_key)
    );

    -- Legs (individual selections)
    CREATE TABLE IF NOT EXISTS legs (
      id SERIAL PRIMARY KEY,
      event_id VARCHAR(255) NOT NULL,
      outcome_name VARCHAR(255) NOT NULL,
      odds DECIMAL(10, 4) NOT NULL,
      ev_percent DECIMAL(10, 4) NOT NULL,
      sport_key VARCHAR(100),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      INDEX idx_ev (ev_percent DESC)
    );

    -- Accumulator bets
    CREATE TABLE IF NOT EXISTS accumulators (
      id SERIAL PRIMARY KEY,
      leg_count INT NOT NULL CHECK (leg_count >= 2 AND leg_count <= 4),
      combined_odds DECIMAL(15, 6) NOT NULL,
      combined_ev DECIMAL(10, 4) NOT NULL,
      kelly_fraction DECIMAL(6, 4) NOT NULL,
      suggested_stake DECIMAL(15, 2) NOT NULL,
      status VARCHAR(50) DEFAULT 'draft',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      INDEX idx_status (status),
      INDEX idx_created (created_at DESC)
    );

    -- Bet placements
    CREATE TABLE IF NOT EXISTS bet_placements (
      id SERIAL PRIMARY KEY,
      accumulator_id INT NOT NULL REFERENCES accumulators(id),
      stake DECIMAL(15, 2) NOT NULL,
      placed_at TIMESTAMPTZ DEFAULT NOW(),
      result VARCHAR(50),
      pnl DECIMAL(15, 2),
      closing_odds DECIMAL(15, 6),
      closing_line_value DECIMAL(10, 4) COMMENT 'CLV: (actual_odds / expected_odds) - 1',
      INDEX idx_placed (placed_at DESC),
      INDEX idx_result (result)
    );

    -- Accumulator leg mappings
    CREATE TABLE IF NOT EXISTS accumulator_legs (
      id SERIAL PRIMARY KEY,
      accumulator_id INT NOT NULL REFERENCES accumulators(id),
      leg_id INT NOT NULL REFERENCES legs(id),
      leg_index INT NOT NULL,
      UNIQUE(accumulator_id, leg_id)
    );

    -- Analytics: daily stats
    CREATE TABLE IF NOT EXISTS daily_stats (
      id SERIAL PRIMARY KEY,
      date DATE NOT NULL UNIQUE,
      bets_analyzed INT DEFAULT 0,
      ev_qualified INT DEFAULT 0,
      bets_placed INT DEFAULT 0,
      total_stake DECIMAL(15, 2) DEFAULT 0,
      pnl DECIMAL(15, 2) DEFAULT 0,
      win_rate DECIMAL(6, 4),
      INDEX idx_date (date DESC)
    );
  `;

  try {
    const statements = sql.split(';').filter(s => s.trim());
    for (const statement of statements) {
      if (statement.trim()) {
        await pool.query(statement + ';');
      }
    }
    console.log('[PG] Tables created/verified');
  } catch (err) {
    console.error('[PG TABLE ERROR]', err);
    // Continue anyway - tables might already exist
  }
}

module.exports = { initDatabase };
