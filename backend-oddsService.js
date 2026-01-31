// backend/src/services/oddsService.js
// Real-time odds fetching from The Odds API + WebSocket broadcast

const axios = require('axios');
const { cacheHelpers } = require('./cache');

const API_BASE = 'https://api.the-odds-api.com/v4';
const API_KEY = process.env.API_KEY;
const SPORTS = ['tennis', 'americanfootball_nfl', 'ice_hockey', 'basketball_nba'];

class OddsPoller {
  constructor(io, db, redis) {
    this.io = io;
    this.db = db;
    this.redis = redis;
    this.isPolling = false;
    this.apiCallCount = 0;
  }

  /**
   * Fetch live odds from The Odds API
   * Aggregates multiple bookmakers (Pinnacle, European, etc.)
   */
  async fetchLiveOdds() {
    try {
      const allEvents = [];

      for (const sport of SPORTS) {
        try {
          const url = `${API_BASE}/sports/${sport}/odds/`;
          const response = await axios.get(url, {
            params: {
              apiKey: API_KEY,
              regions: 'eu',
              markets: 'h2h',
              oddsFormat: 'decimal'
            },
            timeout: 10000
          });

          this.apiCallCount++;
          console.log(`[ODDS] Fetched ${sport}: ${response.data.events?.length || 0} events (API calls: ${this.apiCallCount})`);

          if (response.data.events) {
            allEvents.push(...response.data.events.map(e => ({
              ...e,
              sport_key: sport
            })));
          }

        } catch (err) {
          console.warn(`[ODDS] Failed to fetch ${sport}:`, err.response?.status || err.message);
        }
      }

      return allEvents;

    } catch (err) {
      console.error('[ODDS FETCH ERROR]', err);
      return [];
    }
  }

  /**
   * Process odds and calculate EV for each leg
   * Returns qualified +EV opportunities
   */
  async processOdds(events, evEngine) {
    const qualified = [];

    for (const event of events) {
      for (const bookmaker of event.bookmakers || []) {
        for (const market of bookmaker.markets || []) {
          if (market.key !== 'h2h') continue;

          for (const outcome of market.outcomes || []) {
            const odds = outcome.price;
            
            // RULE 1: Calculate EV
            const evResult = evEngine.calculateLegEV(odds);

            // Cache the EV score
            await cacheHelpers.setEVScore(
              this.redis,
              event.id,
              `${outcome.name}:${bookmaker.key}`,
              evResult
            );

            // Qualify if EV >= threshold
            if (evResult.qualifies) {
              qualified.push({
                eventId: event.id,
                eventKey: event.sport_key,
                homeTeam: event.home_team,
                awayTeam: event.away_team,
                sport: event.sport_key,
                outcome: outcome.name,
                odds: odds,
                bookmaker: bookmaker.key,
                ev: evResult.ev,
                trueProb: evResult.trueProb,
                timestamp: new Date()
              });
            }
          }
        }
      }
    }

    return qualified;
  }

  /**
   * Start polling loop (every 30 seconds)
   */
  async startPolling(evEngine) {
    if (this.isPolling) return;
    this.isPolling = true;

    console.log('[ODDS] Starting polling loop (30s interval)');

    const poll = async () => {
      try {
        // Fetch odds from API
        const events = await this.fetchLiveOdds();

        // Process and calculate EV
        const qualified = await this.processOdds(events, evEngine);

        // Store in cache
        await cacheHelpers.setEVScanResults(this.redis, {
          totalEvents: events.length,
          qualifiedLegs: qualified.length,
          legs: qualified,
          timestamp: new Date()
        });

        // Broadcast via WebSocket
        this.io.to('odds-feed').emit('odds:update', {
          events: events.length,
          qualified: qualified.length,
          legs: qualified.slice(0, 20) // Top 20
        });

        this.io.to('ev-scanner').emit('ev:update', {
          qualified: qualified
        });

      } catch (err) {
        console.error('[ODDS POLL ERROR]', err);
      }

      // Schedule next poll
      if (this.isPolling) {
        setTimeout(poll, 30000);
      }
    };

    // Start first poll immediately
    await poll();
  }

  stopPolling() {
    this.isPolling = false;
    console.log('[ODDS] Polling stopped');
  }
}

function initOddsPoller(io, db, redis) {
  const poller = new OddsPoller(io, db, redis);
  return poller;
}

module.exports = { OddsPoller, initOddsPoller };
