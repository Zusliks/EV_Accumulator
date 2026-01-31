# ⚡ +EV Accumulator Engine

**Production-Grade Betting Strategy Automation**

A disciplined, capital-preservation-focused accumulator bet builder that enforces strict +EV filtering, Kelly criterion sizing, and risk management rules.

---

## 🎯 Core Features

✅ **Rule 1: Only +EV Bets** — Every leg must pass independent EV verification (≥3.0% edge)  
✅ **Rule 2: 2–4 Legs Max** — Limits combinatorial risk; fallback to singles if no acca qualifies  
✅ **Rule 3: Kelly Criterion** — 10% fractional Kelly sizing prevents bankroll ruin  
✅ **Rule 4: Boost Validation** — Boosts accepted only if they flip leg to +EV  

🔄 **Real-time Odds** — WebSocket streaming from The Odds API (250+ bookmakers)  
💾 **Persistent Storage** — PostgreSQL (ACID bets) + MongoDB (analytics)  
⚡ **Sub-30s Processing** — Redis cache + efficient polling  
📊 **Live Dashboard** — React UI with EV scanner, accumulator builder, bet history  
🐳 **Docker-Ready** — One command startup (PostgreSQL, MongoDB, Redis, API)  

---

## 🚀 Quick Start

### Prerequisites

- **Docker Desktop** (includes Docker Compose)  
  Download: https://www.docker.com/products/docker-desktop  
  
- **Node.js 18+** (for local development, optional if using Docker)

- **The Odds API Key** (free tier: 500 req/month)  
  Get one: https://the-odds-api.com

### 1. Clone & Setup

```bash
# Clone the repo
git clone <your-repo-url>
cd ev-accumulator-engine

# Create .env file (docker-compose will use this)
cat > .env << EOF
NODE_ENV=development
PORT=3001
BANKROLL=100
KELLY_FRACTION=0.1
MIN_EV_THRESHOLD=3.0
API_KEY=9b7b869bf56f69090a97ad46a2be6f0c
DATABASE_URL=postgresql://evbetting:ev_secure_pass_123@postgres:5432/accumulator_engine
MONGODB_URI=mongodb://evbetting:ev_mongo_pass_456@mongodb:27017/accumulator_engine?authSource=admin
REDIS_HOST=redis
REDIS_PORT=6379
EOF
```

### 2. Start Services

```bash
# Start all services (PostgreSQL, MongoDB, Redis, Backend API)
docker-compose up -d

# Verify services are running
docker-compose ps

# Check logs
docker-compose logs -f backend
```

### 3. Access Dashboard

```
🎮 Frontend: http://localhost:3000
📡 Backend API: http://localhost:3001/api
🔌 WebSocket: ws://localhost:3001
💾 PostgreSQL: localhost:5432
📦 MongoDB: localhost:27017
⚙️ Redis: localhost:6379
```

### 4. Stop Services

```bash
docker-compose down
```

---

## 📋 API Endpoints

### Health & Config

**GET** `/api/health`  
Check service health

**GET** `/api/config`  
Retrieve current configuration (bankroll, Kelly, min EV, etc.)

### EV Scanner

**GET** `/api/ev-scanner`  
Fetch real-time +EV qualified legs (cached, updates every 30s)

```json
{
  "qualified": 12,
  "legs": [
    {
      "eventId": "event123",
      "sport": "tennis",
      "outcome": "Djokovic",
      "odds": 2.45,
      "ev": 4.32,
      "bookmaker": "pinnacle"
    }
  ]
}
```

### Manual EV Calculation

**POST** `/api/legs/calculate-ev`  
Calculate EV for a single leg

```json
{
  "odds": 2.45,
  "sharpOdds": 2.30
}
```

Response:
```json
{
  "ev": 5.23,
  "qualifies": true,
  "trueProb": 0.42,
  "message": "✓ +EV leg qualifies (5.23%)"
}
```

### Accumulator Combination

**POST** `/api/accumulator/combine`  
Combine 2–4 legs (enforces Rules 1–3)

```json
{
  "legs": [
    { "team": "Djokovic", "odds": 2.45, "ev": 4.32 },
    { "team": "Yankees -1.5", "odds": 1.95, "ev": 3.15 }
  ]
}
```

Response:
```json
{
  "valid": true,
  "accumulator": {
    "legCount": 2,
    "combinedOdds": 4.78,
    "combinedEV": "3.68%",
    "kelly": {
      "fullPercent": "1.234",
      "fractionalPercent": "0.123",
      "suggestedStake": "1.23",
      "potentialReturn": "5.87",
      "potentialProfit": "4.64"
    }
  }
}
```

### Place Bet

**POST** `/api/accumulator/place`  
Save accumulator bet to database

```json
{
  "legs": [ ... ],
  "stake": 1.23
}
```

### Bet History

**GET** `/api/bets/history`  
Retrieve all placed bets with status

### Boost Validation (Rule 4)

**POST** `/api/boost/validate`  
Check if a boost flips leg to +EV

```json
{
  "originalOdds": 2.45,
  "boostedOdds": 2.70,
  "sharpOdds": 2.30
}
```

### Ladder Fallback (Rule 3)

**POST** `/api/accumulator/ladder`  
Generate single-bet ladder if accumulator fails

```json
{
  "legs": [ ... ]
}
```

---

## 🔧 Configuration

Edit `.env` or `docker-compose.yml`:

| Variable | Value | Notes |
|----------|-------|-------|
| `BANKROLL` | 100 | EUR, used for Kelly sizing |
| `KELLY_FRACTION` | 0.1 | 10% = 0.1 (10× safety margin) |
| `MIN_EV_THRESHOLD` | 3.0 | Min EV % to qualify a leg |
| `API_KEY` | your-key | The Odds API key |
| `POSTGRES_PASSWORD` | ev_secure_pass_123 | Change in production |
| `MONGODB_ROOT_PASSWORD` | ev_mongo_pass_456 | Change in production |

---

## 📊 Database Schema

### PostgreSQL (Transactional)

**odds_snapshots** — Real-time price history  
**legs** — Individual selections with EV scores  
**accumulators** — Accumulator records  
**bet_placements** — Placed bets with P&L  
**daily_stats** — Rolling analytics  

### MongoDB (Historical)

**BetPlacements** — Full bet context  
**OddsSnapshots** — Archive historical odds  
**Performance** — CLV tracking, backtest results  

### Redis (Cache)

- `odds:{sport}:{eventKey}` (30s TTL)
- `ev:{eventKey}:{outcomeId}` (30s TTL)
- `acca:{accaId}` (60s TTL)
- `ev-scan-results` (30s TTL)

---

## 🎮 Frontend Usage

1. **+EV Scanner Tab**  
   View all qualified legs; filter by sport  

2. **Accumulator Builder Tab**  
   Click "Add" on legs; see combined odds/EV  
   Kelly stake calculated automatically  

3. **Bet History Tab**  
   Track all placements, P&L, closing line value  

---

## 🧪 Testing

### Unit Tests (EV Engine)

```bash
npm run test
```

### Manual API Testing

```bash
# Health check
curl http://localhost:3001/api/health

# Get config
curl http://localhost:3001/api/config

# Get +EV scanner results
curl http://localhost:3001/api/ev-scanner

# Calculate EV
curl -X POST http://localhost:3001/api/legs/calculate-ev \
  -H "Content-Type: application/json" \
  -d '{"odds": 2.45, "sharpOdds": 2.30}'
```

---

## ⚠️ Production Checklist

- [ ] Change PostgreSQL password in `docker-compose.yml`
- [ ] Change MongoDB root password
- [ ] Enable HTTPS/TLS for API
- [ ] Set up log aggregation (ELK stack or similar)
- [ ] Configure email alerts for bot failures
- [ ] Implement rate limiting on sensitive endpoints
- [ ] Set up database backups (daily)
- [ ] Use environment secrets manager (not .env)
- [ ] Set `NODE_ENV=production`
- [ ] Monitor API call usage (free tier limit: 500/month)

---

## 🔌 WebSocket Events

### Client → Server (Subscribe)

```javascript
socket.emit('subscribe:odds');           // Real-time odds feed
socket.emit('subscribe:ev-scanner');     // +EV leg updates
socket.emit('subscribe:accumulator', 2); // 2-leg accumulator updates
```

### Server → Client (Broadcast)

```javascript
// Odds feed update
socket.on('odds:update', {
  events: 45,
  qualified: 12,
  legs: [ ... ]
});

// EV scanner results
socket.on('ev:update', {
  qualified: [ ... ]
});

// Bet placed notification
socket.on('bet:placed', {
  betId: 'uuid',
  legs: 2,
  stake: 1.23,
  odds: 4.78
});
```

---

## 📈 Performance Notes

- **API Rate Limiting**: Free tier = 500 req/month (≈17/day)  
  Polling every 30s uses ~2,880 req/month (5+ days, then exhausted)  
  **Upgrade to paid tier** for continuous operation  

- **Database**: PostgreSQL pools 20 connections; Redis handles cache hits sub-millisecond  

- **WebSocket**: Socket.io reconnects automatically; browser tab loss = graceful disconnect  

---

## 🚨 Troubleshooting

### Services won't start

```bash
# Check Docker logs
docker-compose logs postgres
docker-compose logs mongodb
docker-compose logs redis
docker-compose logs backend

# Rebuild images
docker-compose build --no-cache
docker-compose up -d
```

### No odds data in scanner

- Verify API key is correct in `.env`
- Check if free tier credits exhausted (500/month)
- Look at `docker-compose logs backend | grep ODDS`

### Database connection errors

```bash
# Verify PostgreSQL is running
docker exec ev-postgres psql -U evbetting -c "SELECT 1"

# Check MongoDB
docker exec ev-mongodb mongosh -u evbetting -p ev_mongo_pass_456
```

### Clear all data and restart

```bash
docker-compose down -v          # Remove volumes
docker-compose up -d            # Fresh start
```

---

## 📚 References

- **Expected Value**: https://en.wikipedia.org/wiki/Expected_value  
- **Kelly Criterion**: https://en.wikipedia.org/wiki/Kelly_criterion  
- **The Odds API**: https://the-odds-api.com  
- **Pinnacle Sharp Odds**: https://www.pinnacle.com  
- **CLV (Closing Line Value)**: Industry standard for validating edge  

---

## 📝 License

MIT

---

## 🤝 Support

For issues or questions:
1. Check logs: `docker-compose logs -f`
2. Verify API key and credits
3. Ensure Docker has sufficient resources (4GB+ RAM)
4. Review configuration in `.env`

---

**Built with discipline. Tested for edge. Automated for consistency.**

⚡ +EV Accumulator Engine v1.0.0
