// Market data. Everything here is read-only public data. Nothing places orders.
//  - Coins: Binance public market data (two hosts), Coinbase Exchange as backup.
//  - Stocks: data/market.json, refreshed by a GitHub Action from Yahoo Finance
//    (about 15 minutes behind). With a Twelve Data key, live candles instead.

const STABLE = new Set(["USDC", "FDUSD", "TUSD", "USDP", "DAI", "BUSD", "EUR", "EURI", "USDE", "PYUSD", "AEUR", "XUSD", "USD1", "BFUSD", "RLUSD", "WBTC", "WBETH", "PAXG", "BNSOL"]);
const LEVERAGED = /(UP|DOWN|BULL|BEAR)USDT$/;
const BINANCE = ["https://data-api.binance.vision", "https://api.binance.com"];

export const COIN_NAMES = {
  BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", XRP: "XRP", DOGE: "Dogecoin", BNB: "BNB", ADA: "Cardano",
  AVAX: "Avalanche", LINK: "Chainlink", SUI: "Sui", LTC: "Litecoin", BCH: "Bitcoin Cash", DOT: "Polkadot",
  XLM: "Stellar", SHIB: "Shiba Inu", PEPE: "Pepe", NEAR: "Near", APT: "Aptos", UNI: "Uniswap", AAVE: "Aave",
  HBAR: "Hedera", FET: "Fetch.ai", ONDO: "Ondo", SEI: "Sei", WIF: "dogwifhat", BONK: "Bonk", TRX: "Tron",
  TON: "Toncoin", ARB: "Arbitrum", OP: "Optimism", INJ: "Injective", TIA: "Celestia", ENA: "Ethena",
  TAO: "Bittensor", WLD: "Worldcoin", RENDER: "Render", FLOKI: "Floki", TRUMP: "Official Trump",
  PENGU: "Pudgy Penguins", JUP: "Jupiter", ICP: "Internet Computer", FIL: "Filecoin", ETC: "Ethereum Classic",
  CRV: "Curve", LDO: "Lido", VIRTUAL: "Virtuals", HYPE: "Hyperliquid", KAITO: "Kaito", ALGO: "Algorand",
  ATOM: "Cosmos", XMR: "Monero", ZEC: "Zcash", S: "Sonic", PUMP: "Pump.fun", ASTER: "Aster", WLFI: "World Liberty",
};

export const STOCK_NAMES = {
  NVDA: "Nvidia", AAPL: "Apple", MSFT: "Microsoft", GOOGL: "Alphabet", AMZN: "Amazon", META: "Meta",
  TSLA: "Tesla", AVGO: "Broadcom", AMD: "AMD", PLTR: "Palantir", MSTR: "Strategy", COIN: "Coinbase",
  HOOD: "Robinhood", SMCI: "Supermicro", SOFI: "SoFi", MARA: "MARA", RIOT: "Riot", RIVN: "Rivian",
  NFLX: "Netflix", MU: "Micron", INTC: "Intel", SNAP: "Snap", RDDT: "Reddit", ARM: "Arm", IONQ: "IonQ",
  RKLB: "Rocket Lab", HIMS: "Hims & Hers", SPY: "S&P 500 ETF", QQQ: "Nasdaq 100 ETF", UBER: "Uber",
  CRWD: "CrowdStrike", SHOP: "Shopify", BABA: "Alibaba", NIO: "NIO", APP: "AppLovin", ORCL: "Oracle",
};

export const BIG_TECH = ["NVDA", "AAPL", "MSFT", "GOOGL"];
export const WATCHLIST = ["NVDA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA", "AVGO"];

async function getJSON(url, { timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

let binanceHost = null;
async function binance(path) {
  const hosts = binanceHost ? [binanceHost, ...BINANCE.filter((h) => h !== binanceHost)] : BINANCE;
  let err;
  for (const h of hosts) {
    try {
      const j = await getJSON(h + path);
      binanceHost = h;
      return j;
    } catch (e) { err = e; }
  }
  throw err;
}

// Run async jobs with a small concurrency cap.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch (e) { out[k] = null; }
    }
  }));
  return out;
}

const fromBinance = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] });

// The hottest coins right now: most traded USDT pairs on Binance, with 5m candles.
export async function loadCoins({ limit = 24 } = {}) {
  try {
    const all = await binance("/api/v3/ticker/24hr?type=MINI");
    const rows = all
      .filter((t) => t.symbol.endsWith("USDT") && !LEVERAGED.test(t.symbol))
      .map((t) => ({ ...t, base: t.symbol.slice(0, -4), qv: +t.quoteVolume }))
      .filter((t) => !STABLE.has(t.base) && t.qv > 5e6 && +t.lastPrice > 0)
      .sort((a, b) => b.qv - a.qv)
      .slice(0, limit);
    const candles = await pool(rows, 6, (t) =>
      binance(`/api/v3/klines?symbol=${t.symbol}&interval=5m&limit=1000`).then((ks) => ks.map(fromBinance)));
    return {
      source: "Binance",
      items: rows.map((t, i) => ({
        symbol: t.base, name: COIN_NAMES[t.base] || t.base, pair: t.symbol, quoteVolume: t.qv,
        change24h: ((+t.lastPrice - +t.openPrice) / +t.openPrice) * 100, candles: candles[i],
      })).filter((x) => x.candles && x.candles.length > 60),
    };
  } catch (e) {
    console.warn("Binance unavailable, trying Coinbase", e);
    return loadCoinsCoinbase();
  }
}

const COINBASE = "https://api.exchange.coinbase.com";
const CB_LIST = ["BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "AVAX", "LINK", "SUI", "LTC", "BCH", "DOT", "XLM", "SHIB", "PEPE", "NEAR", "APT", "UNI", "AAVE", "HBAR", "FET", "ONDO", "SEI", "BONK"];

async function loadCoinsCoinbase() {
  const rows = await pool(CB_LIST, 4, async (base) => {
    const id = `${base}-USD`;
    const [stats, raw] = await Promise.all([
      getJSON(`${COINBASE}/products/${id}/stats`),
      getJSON(`${COINBASE}/products/${id}/candles?granularity=300`),
    ]);
    const candles = raw.map((k) => ({ t: k[0] * 1000, l: +k[1], h: +k[2], o: +k[3], c: +k[4], v: +k[5] })).sort((a, b) => a.t - b.t);
    return {
      symbol: base, name: COIN_NAMES[base] || base, pair: id, quoteVolume: +stats.volume * +stats.last,
      change24h: ((+stats.last - +stats.open) / +stats.open) * 100, candles,
    };
  });
  const items = rows.filter((x) => x && x.candles.length > 60);
  if (!items.length) throw new Error("No coin data source answered. Check your connection.");
  return { source: "Coinbase", items };
}

export async function loadCoinCandles(pair, interval = "5m", limit = 1000) {
  if (pair.includes("-")) {
    const g = { "1m": 60, "5m": 300, "1h": 3600, "1d": 86400 }[interval] || 300;
    const raw = await getJSON(`${COINBASE}/products/${pair}/candles?granularity=${g}`);
    return raw.map((k) => ({ t: k[0] * 1000, l: +k[1], h: +k[2], o: +k[3], c: +k[4], v: +k[5] })).sort((a, b) => a.t - b.t);
  }
  const ks = await binance(`/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${limit}`);
  return ks.map(fromBinance);
}

// ---------- Stocks ----------

const unpack = (rows) => (rows || []).map((r) => ({ t: r[0] * 1000, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }))
  .filter((c) => Number.isFinite(c.c) && Number.isFinite(c.o));

let snapshot = null;
export function resetStockSnapshot() { snapshot = null; }
export async function loadStockSnapshot() {
  if (snapshot) return snapshot;
  const j = await getJSON(`data/market.json?v=${Math.floor(Date.now() / 300000)}`);
  const intraday = {}, daily = {};
  for (const [s, rows] of Object.entries(j.intraday || {})) intraday[s] = unpack(rows);
  for (const [s, rows] of Object.entries(j.daily || {})) daily[s] = unpack(rows);
  snapshot = { updated: j.updated ? new Date(j.updated) : null, intraday, daily, source: j.source || "Yahoo Finance" };
  return snapshot;
}

// Twelve Data returns New York wall-clock times. Turn them into real instants.
function nyToEpoch(s) {
  const [d, tm = "00:00:00"] = s.split(" ");
  const asUTC = Date.parse(`${d}T${tm}Z`);
  const probe = new Date(asUTC);
  const ny = new Date(probe.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  return asUTC + (utc - ny);
}

export async function twelveData(symbol, interval, key, outputsize = 400) {
  const u = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=${interval}&outputsize=${outputsize}&apikey=${encodeURIComponent(key)}`;
  const j = await getJSON(u);
  if (j.status === "error") throw new Error(j.message || "Twelve Data error");
  return j.values.map((v) => ({ t: nyToEpoch(v.datetime), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume || 0 }))
    .sort((a, b) => a.t - b.t);
}

export function usMarketStatus(now = new Date()) {
  const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const day = ny.getDay();
  const mins = ny.getHours() * 60 + ny.getMinutes();
  if (day === 0 || day === 6) return { open: false, label: "US market closed for the weekend" };
  if (mins >= 570 && mins < 960) return { open: true, label: "US market open" };
  if (mins >= 240 && mins < 570) return { open: false, label: "US pre-market" };
  if (mins >= 960 && mins < 1200) return { open: false, label: "US after-hours" };
  return { open: false, label: "US market closed" };
}
