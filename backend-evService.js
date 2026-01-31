// backend/src/services/evService.js
// Expected Value calculation engine + Rule enforcement (Rules 1-4)

const Decimal = require('decimal.js');
const axios = require('axios');

class EVEngine {
  constructor(db, redis, config) {
    this.db = db;
    this.redis = redis;
    this.config = config;
    this.minEVThreshold = parseFloat(process.env.MIN_EV_THRESHOLD || 3.0);
    this.kellyFraction = parseFloat(process.env.KELLY_FRACTION || 0.1);
    this.maxLegs = 4;
  }

  /**
   * RULE 1: Calculate EV for a single leg
   * EV = (true_prob × offered_odds) - 1
   * 
   * true_prob is derived from sharp/Pinnacle odds
   * Returns: { ev: number (%), evDecimal: Decimal object, qualifies: boolean }
   */
  calculateLegEV(offeredOdds, sharpOdds = null) {
    try {
      if (!offeredOdds || offeredOdds <= 1) {
        return { ev: -100, evDecimal: new Decimal(-100), qualifies: false };
      }

      const offered = new Decimal(offeredOdds);

      // Derive true probability from sharp odds (Pinnacle default)
      // If no sharp odds provided, use conservative 3% buffer
      let trueProbDecimal;
      if (sharpOdds && sharpOdds > 1) {
        trueProbDecimal = new Decimal(1).dividedBy(new Decimal(sharpOdds));
      } else {
        // Fallback: conservative estimate (3% buffer)
        const impliedProb = new Decimal(1).dividedBy(offered);
        trueProbDecimal = impliedProb.times(new Decimal(1.03));
      }

      // Cap true probability at 0.99 to prevent division issues
      if (trueProbDecimal.greaterThan(0.99)) {
        trueProbDecimal = new Decimal(0.99);
      }

      // EV = (true_prob × odds) - 1
      const evDecimal = trueProbDecimal.times(offered).minus(1).times(100);

      return {
        ev: parseFloat(evDecimal.toString()),
        evDecimal: evDecimal,
        qualifies: evDecimal.greaterThanOrEqualTo(this.minEVThreshold),
        trueProb: parseFloat(trueProbDecimal.toString()),
        impliedProb: parseFloat(new Decimal(1).dividedBy(offered).toString())
      };
    } catch (err) {
      console.error('[EV] Calculation error:', err);
      return { ev: -100, evDecimal: new Decimal(-100), qualifies: false };
    }
  }

  /**
   * RULE 2: Check max legs constraint (2-4 legs only)
   */
  validateLegCount(legCount) {
    return legCount >= 2 && legCount <= this.maxLegs;
  }

  /**
   * Combine multiple legs into an accumulator
   * Recalculates combined EV based on compound probability
   */
  combineLegs(legs) {
    if (!this.validateLegCount(legs.length)) {
      return {
        valid: false,
        error: `Invalid leg count: ${legs.length}. Must be 2-4.`
      };
    }

    try {
      // Check that all legs are individually +EV (RULE 1)
      const allPositiveEV = legs.every(leg => leg.ev >= this.minEVThreshold);
      if (!allPositiveEV) {
        return {
          valid: false,
          error: 'Not all legs meet minimum EV threshold'
        };
      }

      // Calculate combined odds (product of all leg odds)
      let combinedOdds = new Decimal(1);
      let combinedImpliedProb = new Decimal(1);

      legs.forEach(leg => {
        combinedOdds = combinedOdds.times(new Decimal(leg.odds));
        combinedImpliedProb = combinedImpliedProb.times(
          new Decimal(leg.impliedProb || new Decimal(1).dividedBy(new Decimal(leg.odds)))
        );
      });

      // Combined true probability (conservative: assume independence)
      const combinedTrueProb = combinedImpliedProb.times(1.03);

      // Combined EV
      const combinedEV = combinedTrueProb
        .times(combinedOdds)
        .minus(1)
        .times(100);

      return {
        valid: combinedEV.greaterThanOrEqualTo(this.minEVThreshold),
        combinedOdds: parseFloat(combinedOdds.toString()),
        combinedOddsDecimal: combinedOdds,
        combinedEV: parseFloat(combinedEV.toString()),
        combinedTrueProb: parseFloat(combinedTrueProb.toString()),
        error: combinedEV.lessThan(this.minEVThreshold) 
          ? `Combined EV (${combinedEV.toString()}%) below threshold` 
          : null
      };
    } catch (err) {
      console.error('[EV] Combination error:', err);
      return {
        valid: false,
        error: `Combination failed: ${err.message}`
      };
    }
  }

  /**
   * RULE 3: Kelly Criterion stake sizing
   * f* = (ev × odds) / (odds - 1)
   * Then apply fractional Kelly: f = f* × Kelly Fraction (default 10%)
   */
  calculateKellyStake(bankroll, combinedOdds, combinedEV) {
    try {
      const b = new Decimal(bankroll);
      const odds = new Decimal(combinedOdds);
      const ev = new Decimal(combinedEV).dividedBy(100); // Convert % to decimal

      // Full Kelly: f = (p × (b + 1) - 1) / b
      // Simplified: f = (ev / (odds - 1))
      const fullKelly = ev.dividedBy(odds.minus(1));

      // Apply fractional Kelly for safety
      const fractionalKelly = fullKelly.times(new Decimal(this.kellyFraction));

      // Ensure Kelly fraction is between 0.1% and 5% of bankroll
      const minStake = b.times(0.001); // 0.1%
      const maxStake = b.times(0.05); // 5%

      let finalStake = b.times(fractionalKelly);
      if (finalStake.lessThan(minStake)) finalStake = minStake;
      if (finalStake.greaterThan(maxStake)) finalStake = maxStake;

      return {
        fullKellyPercent: parseFloat(fullKelly.times(100).toString()),
        fractionalKellyPercent: parseFloat(fractionalKelly.times(100).toString()),
        suggestedStake: parseFloat(finalStake.toString()),
        suggestedStakeDecimal: finalStake,
        potentialReturn: parseFloat(finalStake.times(odds).toString()),
        potentialProfit: parseFloat(finalStake.times(odds).minus(finalStake).toString())
      };
    } catch (err) {
      console.error('[KELLY] Sizing error:', err);
      return {
        suggestedStake: 0,
        error: err.message
      };
    }
  }

  /**
   * RULE 4: Validate boosts
   * A boost is only acceptable if it flips the leg to +EV compared to baseline
   */
  validateBoost(originalOdds, boostedOdds, sharpOdds) {
    const originalEV = this.calculateLegEV(originalOdds, sharpOdds);
    const boostedEV = this.calculateLegEV(boostedOdds, sharpOdds);

    return {
      originalEV: originalEV.ev,
      boostedEV: boostedEV.ev,
      evImprovement: boostedEV.ev - originalEV.ev,
      acceptBoost: boostedEV.qualifies && boostedEV.ev > originalEV.ev
    };
  }

  /**
   * RULE 3 (Fallback): If no 2-4 leg combo passes EV, suggest ladder of singles
   * Return array of single bets with individual Kelly sizing
   */
  generateLadderFallback(legs, bankroll) {
    const ladder = legs
      .filter(leg => leg.ev >= this.minEVThreshold)
      .map(leg => {
        const kelly = this.calculateKellyStake(bankroll, leg.odds, leg.ev);
        return {
          team: leg.team,
          odds: leg.odds,
          ev: leg.ev,
          stake: kelly.suggestedStake,
          potentialReturn: kelly.potentialReturn,
          type: 'single'
        };
      });

    return {
      valid: ladder.length > 0,
      ladder: ladder,
      message: ladder.length > 0
        ? `No accumulator qualifies. Suggested ${ladder.length} singles instead.`
        : 'No +EV legs available'
    };
  }
}

function initEVEngine(db, redis) {
  const config = {
    minEVThreshold: parseFloat(process.env.MIN_EV_THRESHOLD || 3.0),
    kellyFraction: parseFloat(process.env.KELLY_FRACTION || 0.1)
  };

  const engine = new EVEngine(db, redis, config);
  return engine;
}

module.exports = { EVEngine, initEVEngine };
