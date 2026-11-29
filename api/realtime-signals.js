/**
 * Vercel Serverless Function: Real-Time Multi-Timeframe OHLC Market Feed
 * Enforces Supabase Auth + Admin/Active-Subscription access control.
 * Uses TWELVEDATA_API_KEY when configured in Vercel Env, otherwise real multi-TF OHLC from Yahoo Finance.
 * Strictly zero Math.random / simulated prices; sub-minute (S5-S30) and Pocket Option OTC remain blocked.
 */

const DEFAULT_SUPABASE_URL = "https://bfeaebzroixydkzbqicd.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_29WEceI965SbvQDsWIlvww_p5I5ZCVj";

const SYMBOLS = [
  { pair: "EUR/USD", yahoo: "EURUSD=X" },
  { pair: "GBP/USD", yahoo: "GBPUSD=X" },
  { pair: "USD/JPY", yahoo: "USDJPY=X" },
  { pair: "EUR/JPY", yahoo: "EURJPY=X" },
  { pair: "GBP/JPY", yahoo: "GBPJPY=X" },
  { pair: "AUD/USD", yahoo: "AUDUSD=X" },
  { pair: "USD/CAD", yahoo: "USDCAD=X" },
  { pair: "USD/CHF", yahoo: "USDCHF=X" },
  { pair: "EUR/GBP", yahoo: "EURGBP=X" },
  { pair: "XAU/USD", yahoo: "GC=F" },
  { pair: "BTC/USD", yahoo: "BTC-USD", kraken: "XXBTZUSD" },
  { pair: "ETH/USD", yahoo: "ETH-USD", kraken: "XETHZUSD" },
  { pair: "SOL/USD", yahoo: "SOL-USD", kraken: "SOLUSD" },
  { pair: "LTC/USD", yahoo: "LTC-USD", kraken: "XLTCZUSD" },
  { pair: "XRP/USD", yahoo: "XRP-USD", kraken: "XXRPZUSD" },
  { pair: "ADA/USD", yahoo: "ADA-USD", kraken: "ADAUSD" },
  { pair: "AVAX/USD", yahoo: "AVAX-USD", kraken: "AVAXUSD" },
  { pair: "LINK/USD", yahoo: "LINK-USD", kraken: "LINKUSD" },
  { pair: "DOT/USD", yahoo: "DOT-USD", kraken: "DOTUSD" },
  { pair: "DOGE/USD", yahoo: "DOGE-USD", kraken: "XDGUSD" }
];

const TF_CONFIG = {
  S5: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 1, htfKey: "M5", seconds: 5, subMinute: true },
  S10: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 1, htfKey: "M5", seconds: 10, subMinute: true },
  S15: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 1, htfKey: "M5", seconds: 15, subMinute: true },
  S30: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 1, htfKey: "M5", seconds: 30, subMinute: true },
  M1: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 1, htfKey: "M5", seconds: 60 },
  M2: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 2, htfKey: "M15", seconds: 120 },
  M3: { tdInterval: "1min", yfInterval: "1m", yfRange: "1d", krInterval: 1, aggFactor: 3, htfKey: "M15", seconds: 180 },
  M5: { tdInterval: "5min", yfInterval: "5m", yfRange: "5d", krInterval: 5, aggFactor: 1, htfKey: "M15", seconds: 300 },
  M10: { tdInterval: "5min", yfInterval: "5m", yfRange: "5d", krInterval: 5, aggFactor: 2, htfKey: "M30", seconds: 600 },
  M15: { tdInterval: "15min", yfInterval: "15m", yfRange: "5d", krInterval: 15, aggFactor: 1, htfKey: "H1", seconds: 900 },
  M30: { tdInterval: "30min", yfInterval: "30m", yfRange: "1mo", krInterval: 30, aggFactor: 1, htfKey: "H4", seconds: 1800 },
  H1: { tdInterval: "1h", yfInterval: "1h", yfRange: "1mo", krInterval: 60, aggFactor: 1, htfKey: "H4", seconds: 3600 },
  H4: { tdInterval: "4h", yfInterval: "1h", yfRange: "3mo", krInterval: 60, aggFactor: 4, htfKey: "D1", seconds: 14400 },
  D1: { tdInterval: "1day", yfInterval: "1d", yfRange: "6mo", krInterval: 1440, aggFactor: 1, htfKey: "D1", seconds: 86400 }
};

const feedCache = new Map();
const CACHE_TTL_MS = 3_000;

function aggregateBars(bars, factor) {
  if (factor <= 1) return bars;
  const out = [];
  for (let i = 0; i + factor <= bars.length; i += factor) {
    const chunk = bars.slice(i, i + factor);
    out.push({
      time: chunk[0].time,
      open: chunk[0].open,
      high: Math.max(...chunk.map((b) => b.high)),
      low: Math.min(...chunk.map((b) => b.low)),
      close: chunk[chunk.length - 1].close
    });
  }
  return out;
}

function parseTwelveDataValues(values) {
  if (!Array.isArray(values)) return [];
  const bars = [];
  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    const tsStr = row.datetime && row.datetime.includes("T")
      ? `${row.datetime}Z`
      : `${String(row.datetime || "").replace(" ", "T")}Z`;
    const time = Date.parse(tsStr);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    if (Number.isFinite(time) && Number.isFinite(open) && Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close)) {
      bars.push({ time, open, high, low, close });
    }
  }
  return bars;
}

async function fetchTwelveDataInterval(apiKey, tdInterval, outputsize) {
  const cacheKey = `td:${tdInterval}:${outputsize}`;
  const cached = feedCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { barsBySymbol: cached.data };
  }

  const pairList = SYMBOLS.map((s) => s.pair).join(",");
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pairList)}&interval=${encodeURIComponent(tdInterval)}&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) return { barsBySymbol: {}, error: `Twelve Data HTTP ${res.status}` };

  const json = await res.json();
  if (json && json.status === "error") {
    return { barsBySymbol: {}, error: String(json.message || "Twelve Data error") };
  }

  const barsBySymbol = {};
  for (const s of SYMBOLS) {
    const entry = json[s.pair] || (json.meta && json.meta.symbol === s.pair ? json : null);
    if (entry && entry.values) {
      barsBySymbol[s.pair] = parseTwelveDataValues(entry.values);
    }
  }
  feedCache.set(cacheKey, { fetchedAt: Date.now(), data: barsBySymbol });
  return { barsBySymbol };
}

function parseYahooChart(json) {
  const res = json && json.chart && json.chart.result && json.chart.result[0];
  if (!res) return [];
  const timestamps = Array.isArray(res.timestamp) ? res.timestamp : [];
  const quote = (res.indicators && res.indicators.quote && res.indicators.quote[0]) || {};
  const opens = quote.open || [];
  const highs = quote.high || [];
  const lows = quote.low || [];
  const closes = quote.close || [];

  const bars = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (
      typeof t === "number" &&
      o != null &&
      h != null &&
      l != null &&
      c != null &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c)
    ) {
      bars.push({ time: t * 1000, open: o, high: h, low: l, close: c });
    }
  }
  return bars;
}

async function fetchYahooInterval(yfInterval, yfRange) {
  const cacheKey = `yf:${yfInterval}:${yfRange}`;
  const cached = feedCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { barsBySymbol: cached.data };
  }

  const barsBySymbol = {};
  await Promise.all(
    SYMBOLS.map(async (s) => {
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.yahoo)}?interval=${encodeURIComponent(yfInterval)}&range=${encodeURIComponent(yfRange)}`;
        const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) return;
        const j = await r.json();
        const bars = parseYahooChart(j);
        if (bars.length) {
          barsBySymbol[s.pair] = bars;
        }
      } catch {
        // Ignore single symbol error cleanly
      }
    })
  );

  if (!Object.keys(barsBySymbol).length) {
    return { barsBySymbol: {}, error: "Flux marché OHLC temporairement indisponible." };
  }
  feedCache.set(cacheKey, { fetchedAt: Date.now(), data: barsBySymbol });
  return { barsBySymbol };
}

async function fetchKrakenCrypto(krInterval) {
  const cacheKey = `kr:${krInterval}`;
  const cached = feedCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const barsBySymbol = {};
  await Promise.all(
    SYMBOLS.filter((s) => s.kraken).map(async (s) => {
      try {
        const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(s.kraken)}&interval=${krInterval}`;
        const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
        if (!r.ok) return;
        const json = await r.json();
        const key = Object.keys(json?.result || {}).find((k) => k !== "last");
        const rows = key ? json.result[key] : [];
        if (!Array.isArray(rows) || !rows.length) return;
        const bars = [];
        for (const row of rows) {
          if (!Array.isArray(row) || row.length < 5) continue;
          const time = Number(row[0]) * 1000;
          const open = Number(row[1]);
          const high = Number(row[2]);
          const low = Number(row[3]);
          const close = Number(row[4]);
          if ([time, open, high, low, close].every(Number.isFinite)) {
            bars.push({ time, open, high, low, close });
          }
        }
        if (bars.length) barsBySymbol[s.pair] = bars;
      } catch {
        // Fallback to Yahoo cleanly if Kraken is unavailable
      }
    })
  );

  if (Object.keys(barsBySymbol).length) {
    feedCache.set(cacheKey, { fetchedAt: Date.now(), data: barsBySymbol });
  }
  return barsBySymbol;
}

function stripTrailingFlatCloseGhostBars(bars) {
  if (!Array.isArray(bars) || bars.length < 10) return bars;
  let end = bars.length - 1;
  while (
    end > 5 &&
    bars[end].high === bars[end].low &&
    bars[end].open === bars[end].close &&
    bars[end - 1].high === bars[end - 1].low &&
    bars[end].close === bars[end - 1].close
  ) {
    end -= 1;
  }
  return bars.slice(0, end + 1);
}

async function loadRealInterval(spec, twelvedataKey, limitBars = 120) {
  const krCrypto = await fetchKrakenCrypto(spec.krInterval || 1);

  if (twelvedataKey) {
    const td = await fetchTwelveDataInterval(twelvedataKey, spec.tdInterval, Math.min(240, limitBars * spec.aggFactor));
    if (!td.error && Object.keys(td.barsBySymbol).length > 0) {
      const out = {};
      for (const s of SYMBOLS) {
        const raw = krCrypto[s.pair] || td.barsBySymbol[s.pair] || [];
        out[s.pair] = aggregateBars(raw, spec.aggFactor).slice(-limitBars);
      }
      return { source: Object.keys(krCrypto).length ? "twelvedata+kraken" : "twelvedata", barsBySymbol: out };
    }
  }

  const yf = await fetchYahooInterval(spec.yfInterval, spec.yfRange);
  if (yf.error && !Object.keys(krCrypto).length) {
    return { source: "none", barsBySymbol: {}, error: yf.error };
  }

  const out = {};
  for (const s of SYMBOLS) {
    if (krCrypto[s.pair] && krCrypto[s.pair].length) {
      out[s.pair] = aggregateBars(krCrypto[s.pair], spec.aggFactor).slice(-limitBars);
    } else {
      const raw = stripTrailingFlatCloseGhostBars(yf.barsBySymbol[s.pair] || []);
      out[s.pair] = aggregateBars(raw, spec.aggFactor).slice(-limitBars);
    }
  }
  return {
    source: Object.keys(krCrypto).length ? "kraken+yahoo_ohlc" : "yahoo_ohlc",
    barsBySymbol: out
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  if (req.method === "OPTIONS") {
    return res.status(200).send("ok");
  }

  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const supabaseAnon = process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const authHeaders = {
    Authorization: authHeader,
    apikey: supabaseAnon
  };

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: authHeaders });
  if (!userRes.ok) {
    return res.status(401).json({ error: "Invalid session" });
  }
  const user = await userRes.json();
  const isAdmin = user && user.app_metadata && user.app_metadata.role === "admin";

  const cfgRes = await fetch(`${supabaseUrl}/rest/v1/pwa_config?id=eq.1&select=*`, { headers: authHeaders });
  const cfgRows = cfgRes.ok ? await cfgRes.json() : [];
  const cfg = Array.isArray(cfgRows) && cfgRows[0] ? cfgRows[0] : {};

  if (!isAdmin && cfg.maintenance_mode) {
    return res.status(503).json({ error: "Platform under maintenance" });
  }

  if (!isAdmin) {
    const subRes = await fetch(
      `${supabaseUrl}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(user.id)}&status=eq.active&select=id,expires_at&order=expires_at.desc&limit=1`,
      { headers: authHeaders }
    );
    const subs = subRes.ok ? await subRes.json() : [];
    const activeSub = Array.isArray(subs) ? subs[0] : null;
    if (!activeSub || (activeSub.expires_at && Date.parse(activeSub.expires_at) <= Date.now())) {
      return res.status(403).json({ error: "Active subscription required" });
    }
  }

  const reqUrl = new URL(req.url, "https://localhost");
  const tfCode = (reqUrl.searchParams.get("tf") || "M1").toUpperCase();
  const tfSpec = TF_CONFIG[tfCode] || TF_CONFIG.M1;
  const htfSpec = TF_CONFIG[tfSpec.htfKey] || TF_CONFIG.M5;
  const twelvedataKey = process.env.TWELVEDATA_API_KEY || "";

  if (tfSpec.subMinute) {
    return res.status(200).json({
      role: isAdmin ? "admin_free" : "subscriber",
      timeframe: tfCode,
      dataReliable: false,
      marketOpen: false,
      source: "none",
      otcAvailable: false,
      subMinuteUnsupported: true,
      reason: `Le timeframe ${tfCode} (< 1 min) nécessite un flux tick-par-tick dédié. Sélectionnez M1 ou supérieur pour des bougies OHLC réelles.`,
      candles: {},
      htfCandles: {},
      fetchedAt: new Date().toISOString()
    });
  }

  const [primary, htf] = await Promise.all([
    loadRealInterval(tfSpec, twelvedataKey, 100),
    loadRealInterval(htfSpec, twelvedataKey, 70)
  ]);

  if (primary.error) {
    return res.status(200).json({
      role: isAdmin ? "admin_free" : "subscriber",
      timeframe: tfCode,
      dataReliable: false,
      marketOpen: false,
      source: primary.source,
      otcAvailable: false,
      reason: primary.error,
      candles: {},
      htfCandles: {},
      fetchedAt: new Date().toISOString()
    });
  }

  let newestBarMs = 0;
  const maxLiveAgeMs = Math.max(tfSpec.seconds * 6, 900) * 1000;
  const marketOpenBySymbol = {};
  const openPairs = [];
  const closedPairs = [];

  for (const s of SYMBOLS) {
    const bars = primary.barsBySymbol[s.pair] || [];
    const lastMs = bars.length ? bars[bars.length - 1].time : 0;
    if (lastMs > newestBarMs) newestBarMs = lastMs;
    const isLive = lastMs > 0 && Date.now() - lastMs <= maxLiveAgeMs;
    marketOpenBySymbol[s.pair] = isLive;
    if (isLive) openPairs.push(s.pair);
    else closedPairs.push(s.pair);
  }

  const marketOpen = openPairs.length > 0;
  const reason = !marketOpen
    ? "Marchés Forex/Or/Crypto actuellement fermés ou indisponibles (bougies réelles de clôture affichées ; signaux bloqués)."
    : closedPairs.length > 0
      ? `En direct : ${openPairs.join(", ")} · Fermés (week-end / hors séance) : ${closedPairs.join(", ")}.`
      : "";

  return res.status(200).json({
    role: isAdmin ? "admin_free" : "subscriber",
    timeframe: tfCode,
    timeframeSeconds: tfSpec.seconds,
    htfInterval: tfSpec.htfKey,
    dataReliable: newestBarMs > 0,
    marketOpen,
    marketOpenBySymbol,
    serverTimeMs: Date.now(),
    source: primary.source,
    otcAvailable: false,
    otcBlockReason: "Actifs OTC Pocket Option bloqués : aucune source de prix OTC propriétaire synchronisée.",
    reason,
    candles: primary.barsBySymbol,
    htfCandles: htf.barsBySymbol || {},
    fetchedAt: new Date().toISOString()
  });
};
