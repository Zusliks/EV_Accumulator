// backend/src/routes/api.js
// REST API endpoints for +EV scanner, accumulator building, bet placement

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { EVEngine } = require('../services/evService');
const { cacheHelpers } = require('../services/cache');

module.exports = function(db, redis, io) {
  const router = express.Router();
  const evEngine = new EVEngine(db, redis);

  // ============================================
  // GET /api/health
  // ============================================
  router.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString()
    });
  });

  // ============================================
  // GET /api/config
  // ============================================
  router.get('/config', (req, res) => {
    res.json({
      bankroll: parseFloat(process.env.BANKROLL || 100),
      kellyFraction: parseFloat(process.env.KELLY_FRACTION || 0.1),
      minEVThreshold: parseFloat(process.env.MIN_EV_THRESHOLD || 3.0),
      maxLegs: 4,
      sports: ['tennis', 'nfl', 'hockey', 'basketball']
    });
  });

  // ============================================
  // GET /api/ev-scanner
  // Fetch qualified +EV legs from cache
  // ============================================
  router.get('/ev-scanner', async (req, res) => {
    try {
      const results = await cacheHelpers.getEVScanResults(redis);
      if (!results) {
        return res.json({
          qualified: 0,
          legs: [],
          message: 'No data yet. API calls pending...'
        });
      }
      res.json(results);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // POST /api/legs/calculate-ev
  // Manual EV calculation for a leg
  // ============================================
  router.post('/legs/calculate-ev', (req, res) => {
    try {
      const { odds, sharpOdds } = req.body;

      if (!odds || odds <= 1) {
        return res.status(400).json({ error: 'Invalid odds' });
      }

      const evResult = evEngine.calculateLegEV(odds, sharpOdds);

      res.json({
        ...evResult,
        qualifies: evResult.qualifies,
        message: evResult.qualifies
          ? `✓ +EV leg qualifies (${evResult.ev.toFixed(2)}%)`
          : `✗ Below threshold (${evResult.ev.toFixed(2)}%)`
      });

    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // POST /api/accumulator/combine
  // Combine 2-4 legs into accumulator
  // ENFORCES RULES 1-3
  // ============================================
  router.post('/accumulator/combine', (req, res) => {
    try {
      const { legs } = req.body;

      if (!Array.isArray(legs) || legs.length === 0) {
        return res.status(400).json({ error: 'Legs array required' });
      }

      // RULE 2: Validate leg count
      if (!evEngine.validateLegCount(legs.length)) {
        return res.status(400).json({
          error: `Invalid leg count: ${legs.length}. Must be 2-4.`
        });
      }

      // Combine and calculate
      const combination = evEngine.combineLegs(legs);

      if (!combination.valid) {
        return res.json({
          valid: false,
          error: combination.error,
          fallback: evEngine.generateLadderFallback(legs, parseFloat(process.env.BANKROLL || 100))
        });
      }

      // RULE 3: Calculate Kelly stake
      const bankroll = parseFloat(process.env.BANKROLL || 100);
      const kelly = evEngine.calculateKellyStake(bankroll, combination.combinedOdds, combination.combinedEV);

      res.json({
        valid: true,
        accumulator: {
          legCount: legs.length,
          combinedOdds: combination.combinedOdds,
          combinedEV: combination.combinedEV.toFixed(2) + '%',
          kelly: {
            fullPercent: kelly.fullKellyPercent.toFixed(3),
            fractionalPercent: kelly.fractionalKellyPercent.toFixed(3),
            suggestedStake: kelly.suggestedStake.toFixed(2),
            potentialReturn: kelly.potentialReturn.toFixed(2),
            potentialProfit: kelly.potentialProfit.toFixed(2)
          }
        }
      });

    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // POST /api/accumulator/place
  // Place accumulator bet (save to DB)
  // ============================================
  router.post('/accumulator/place', async (req, res) => {
    try {
      const { legs, stake } = req.body;

      if (!Array.isArray(legs) || legs.length === 0) {
        return res.status(400).json({ error: 'Legs required' });
      }

      const combination = evEngine.combineLegs(legs);
      if (!combination.valid) {
        return res.status(400).json({ error: combination.error });
      }

      const betId = uuidv4();
      const placedAt = new Date();

      // Save to PostgreSQL (ACID transaction)
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');

        // Insert accumulator
        const accaResult = await client.query(
          `INSERT INTO accumulators 
           (leg_count, combined_odds, combined_ev, kelly_fraction, suggested_stake, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [
            legs.length,
            combination.combinedOdds,
            combination.combinedEV,
            process.env.KELLY_FRACTION || 0.1,
            stake,
            'placed'
          ]
        );

        const accaId = accaResult.rows[0].id;

        // Insert bet placement
        await client.query(
          `INSERT INTO bet_placements (accumulator_id, stake, placed_at, result)
           VALUES ($1, $2, $3, $4)`,
          [accaId, stake, placedAt, 'pending']
        );

        await client.query('COMMIT');
        client.release();

        // Also save to MongoDB for analytics
        await db.models.BetPlacement.create({
          accumulatorId: accaId,
          betId: betId,
          legs: legs,
          combinedOdds: combination.combinedOdds,
          stake: stake,
          placedAt: placedAt,
          status: 'pending'
        });

        // Broadcast via WebSocket
        io.emit('bet:placed', {
          betId,
          legs: legs.length,
          stake: stake,
          odds: combination.combinedOdds,
          timestamp: placedAt
        });

        res.json({
          success: true,
          betId: betId,
          accumulatorId: accaId,
          legs: legs.length,
          stake: stake,
          odds: combination.combinedOdds,
          message: `Bet placed! Potential return: €${(stake * combination.combinedOdds).toFixed(2)}`
        });

      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

    } catch (err) {
      console.error('[BET PLACE ERROR]', err);
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // GET /api/bets/history
  // Fetch bet history
  // ============================================
  router.get('/bets/history', async (req, res) => {
    try {
      const bets = await db.models.BetPlacement.find()
        .sort({ placedAt: -1 })
        .limit(50);

      res.json({ bets, count: bets.length });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // RULE 4: POST /api/boost/validate
  // Validate if a boost flips leg to +EV
  // ============================================
  router.post('/boost/validate', (req, res) => {
    try {
      const { originalOdds, boostedOdds, sharpOdds } = req.body;

      const validation = evEngine.validateBoost(originalOdds, boostedOdds, sharpOdds);

      res.json({
        originalEV: validation.originalEV.toFixed(2) + '%',
        boostedEV: validation.boostedEV.toFixed(2) + '%',
        improvement: validation.evImprovement.toFixed(2) + '%',
        acceptBoost: validation.acceptBoost,
        message: validation.acceptBoost
          ? '✓ Boost qualifies (flips to +EV)'
          : '✗ Boost does not improve EV enough'
      });

    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================
  // RULE 3 (Fallback): GET /api/accumulator/ladder
  // Generate single-bet ladder if acca fails
  // ============================================
  router.post('/accumulator/ladder', (req, res) => {
    try {
      const { legs } = req.body;
      const bankroll = parseFloat(process.env.BANKROLL || 100);

      const ladder = evEngine.generateLadderFallback(legs, bankroll);

      res.json(ladder);

    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
};
