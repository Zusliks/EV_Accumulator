// backend/src/services/cache.js
// Redis cache for real-time odds, EV scores, accumulators

const redis = require('redis');

async function initRedis() {
  try {
    const client = redis.createClient({
      host: process.env.REDIS_HOST || 'localhost',
      port: process.env.REDIS_PORT || 6379,
      socket: {
        reconnectStrategy: (retries) => Math.min(retries * 50, 500)
      }
    });

    client.on('error', (err) => {
      console.error('[REDIS ERROR]', err);
    });

    await client.connect();
    console.log('[REDIS] Connected');

    return client;
  } catch (err) {
    console.error('[REDIS INIT ERROR]', err);
    throw err;
  }
}

// Cache helpers
const cacheHelpers = {
  // Store live odds with 30-second TTL
  setOdds: async (client, sport, eventKey, odds) => {
    const key = `odds:${sport}:${eventKey}`;
    await client.setEx(key, 30, JSON.stringify(odds));
  },

  getOdds: async (client, sport, eventKey) => {
    const key = `odds:${sport}:${eventKey}`;
    const data = await client.get(key);
    return data ? JSON.parse(data) : null;
  },

  // Store EV scores with 30-second TTL
  setEVScore: async (client, eventKey, outcomeId, evScore) => {
    const key = `ev:${eventKey}:${outcomeId}`;
    await client.setEx(key, 30, JSON.stringify(evScore));
  },

  getEVScore: async (client, eventKey, outcomeId) => {
    const key = `ev:${eventKey}:${outcomeId}`;
    const data = await client.get(key);
    return data ? JSON.parse(data) : null;
  },

  // Store accumulator recommendation with 60-second TTL
  setAccumulatorRec: async (client, accaId, rec) => {
    const key = `acca:${accaId}`;
    await client.setEx(key, 60, JSON.stringify(rec));
  },

  getAccumulatorRec: async (client, accaId) => {
    const key = `acca:${accaId}`;
    const data = await client.get(key);
    return data ? JSON.parse(data) : null;
  },

  // Store +EV scanner results with 30-second TTL
  setEVScanResults: async (client, results) => {
    const key = 'ev-scan-results';
    await client.setEx(key, 30, JSON.stringify(results));
  },

  getEVScanResults: async (client) => {
    const data = await client.get('ev-scan-results');
    return data ? JSON.parse(data) : null;
  }
};

module.exports = { initRedis, cacheHelpers };
