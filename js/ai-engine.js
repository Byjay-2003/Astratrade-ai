import { getMarketSnapshot, stepAllSeries } from "./market.js";

export const TIMEFRAMES = {
  S5: { code: "S5", seconds: 5, label: "S5 · 5 sec" },
  S10: { code: "S10", seconds: 10, label: "S10 · 10 sec" },
  S15: { code: "S15", seconds: 15, label: "S15 · 15 sec" },
  S30: { code: "S30", seconds: 30, label: "S30 · 30 sec" },
  M1: { code: "M1", seconds: 60, label: "M1 · 1 min" },
  M2: { code: "M2", seconds: 120, label: "M2 · 2 min" },
  M3: { code: "M3", seconds: 180, label: "M3 · 3 min" },
  M5: { code: "M5", seconds: 300, label: "M5 · 5 min" },
  M10: { code: "M10", seconds: 600, label: "M10 · 10 min" },
  M15: { code: "M15", seconds: 900, label: "M15 · 15 min" },
  M30: { code: "M30", seconds: 1800, label: "M30 · 30 min" },
  H1: { code: "H1", seconds: 3600, label: "H1 · 1 h" },
  H4: { code: "H4", seconds: 14400, label: "H4 · 4 h" },
  D1: { code: "D1", seconds: 86400, label: "D1 · 1 jour" }
};

const candleCache = new Map();
const historyByTf = {};
const lastVerificationByTf = {};

function computeEMA(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function computeRSI(values, period = 14) {
  if (values.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  const start = values.length - period;
  for (let i = start; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 90;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function computeATR(values, fallbackStep, period = 10) {
  if (values.length < 3) return fallbackStep * 2;
  let sum = 0;
  const start = Math.max(1, values.length - period);
  let count = 0;
  for (let i = start; i < values.length; i++) {
    sum += Math.abs(values[i] - values[i - 1]);
    count++;
  }
  return Math.max(fallbackStep, count ? sum / count : fallbackStep * 2);
}

function computeBollingerPosition(values, period = 20) {
  const slice = values.slice(-period);
  if (slice.length < 5) return 0.5;
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((sum, v) => sum + (v - mean) ** 2, 0) / slice.length;
  const std = Math.sqrt(variance) || 1e-6;
  const upper = mean + 2 * std;
  const lower = mean - 2 * std;
  const last = slice[slice.length - 1];
  return Math.min(1, Math.max(0, (last - lower) / (upper - lower)));
}

function analyzeAsset(asset, tfCode) {
  const { symbol, decimals, step, values, lastPrice } = asset;
  const emaFast = computeEMA(values.slice(-14), 5);
  const emaSlow = computeEMA(values.slice(-24), 12);
  const emaPrevFast = computeEMA(values.slice(-16, -2), 5);
  const emaSlope = emaFast - emaPrevFast;
  const rsi = computeRSI(values, 14);
  const atr = computeATR(values, step, 10);
  const bbPos = computeBollingerPosition(values, 20);
  const prev3 = values[Math.max(0, values.length - 4)];
  const momentum = lastPrice - prev3;

  let score = 0;
  if (emaFast > emaSlow) score += 1.25;
  else if (emaFast < emaSlow) score -= 1.25;

  if (emaSlope > 0) score += 0.65;
  else if (emaSlope < 0) score -= 0.65;

  if (momentum > 0) score += 0.75;
  else if (momentum < 0) score -= 0.75;

  if (rsi >= 53 && rsi <= 70) score += 0.85;
  else if (rsi <= 47 && rsi >= 30) score -= 0.85;
  else if (rsi > 75 || bbPos > 0.92) score -= 1.1;
  else if (rsi < 25 || bbPos < 0.08) score += 1.1;

  const isBullish = score >= 0;
  const strength = Math.min(1, Math.abs(score) / 3.5);
  const confidence = Math.round(70 + strength * 24);
  const quality =
    confidence >= 84 ? "Signal Fort" : confidence >= 76 ? "Signal Modéré" : "Prudence";

  const emaTag = emaFast >= emaSlow ? "EMA5 > EMA12" : "EMA5 < EMA12";
  const reason = `${emaTag} · RSI ${Math.round(rsi)} · ${quality}`;

  const sec = (TIMEFRAMES[tfCode] || TIMEFRAMES.M1).seconds;
  const tfMult = Math.max(0.45, Math.min(6, Math.sqrt(sec / 60)));
  const tpDist = Math.max(step * 3 * tfMult, atr * 2.8 * tfMult);
  const slDist = Math.max(step * 2 * tfMult, atr * 1.7 * tfMult);
  const entry = lastPrice;
  const tp = isBullish ? entry + tpDist : entry - tpDist;
  const sl = isBullish ? entry - slDist : entry + slDist;

  return {
    symbol,
    decimals,
    isBullish,
    action: isBullish ? "BUY" : "SELL",
    confidence,
    quality,
    reason,
    entryNum: entry,
    entry: entry.toFixed(decimals),
    tp: tp.toFixed(decimals),
    sl: sl.toFixed(decimals)
  };
}

/**
 * Compute candle window and live countdown for any supported trading timeframe (S5..D1).
 */
export function getCandleWindowInfo(timeframe = "M1") {
  const tfDef = TIMEFRAMES[timeframe] || TIMEFRAMES.M1;
  const periodSec = tfDef.seconds;
  const periodMs = periodSec * 1000;
  const now = Date.now();
  const candleStartMs = Math.floor(now / periodMs) * periodMs;
  const nextCandleMs = candleStartMs + periodMs;
  const remainingSec = Math.max(0, Math.ceil((nextCandleMs - now) / 1000));

  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const pad = (n) => String(n).padStart(2, "0");

  const remainingText =
    periodSec >= 3600
      ? `${pad(hours)}:${pad(mins)}:${pad(secs)}`
      : `${pad(mins)}:${pad(secs)}`;

  const candleLabel = new Date(candleStartMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: periodSec < 60 ? "2-digit" : undefined
  });

  return {
    tf: tfDef.code,
    label: tfDef.label,
    periodSec,
    candleStartMs,
    nextCandleMs,
    remainingSec,
    remainingText,
    candleLabel
  };
}

export function playSignalChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [660, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.05, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.2);
    });
  } catch {
    // Ignore autoplay restrictions silently
  }
}

export function getSignalHistory(timeframe = "M1", marketFilter = "all", pairFilter = "all") {
  const tf = (TIMEFRAMES[timeframe] || TIMEFRAMES.M1).code;
  const list = historyByTf[tf] || [];
  return list.filter((item) => {
    const matchMarket = marketFilter === "all" || item.marketKey === marketFilter;
    const matchPair = pairFilter === "all" || item.pairRaw === pairFilter;
    return matchMarket && matchPair;
  });
}

export function getLastVerification(timeframe = "M1", marketFilter = "all", pairFilter = "all") {
  const list = getSignalHistory(timeframe, marketFilter, pairFilter);
  const closed = list.filter((item) => item.status === "verified" || item.status === "failed");
  if (closed.length > 0) return closed[0];
  const tf = (TIMEFRAMES[timeframe] || TIMEFRAMES.M1).code;
  return lastVerificationByTf[tf] || null;
}

function verifyClosedPredictions(tfCode, currentCandleStartMs, snap) {
  const list = historyByTf[tfCode] || [];
  let latestClosed = null;

  list.forEach((item) => {
    if (item.status === "pending" && item.candleStartMs < currentCandleStartMs) {
      const asset = snap[item.pairRaw];
      if (!asset) return;
      const exitPrice = asset.lastPrice;
      const isGood =
        item.action === "BUY" ? exitPrice > item.entryNum : exitPrice < item.entryNum;
      item.exitNum = exitPrice;
      item.exit = exitPrice.toFixed(item.decimals);
      item.status = isGood ? "verified" : "failed";
      if (!latestClosed) latestClosed = item;
    }
  });

  if (latestClosed) {
    lastVerificationByTf[tfCode] = latestClosed;
  }
}

/**
 * Autonomous AI prediction engine locked per selected timeframe candle (online-only).
 * Automatically verifies closed predictions against actual market exit price.
 */
export function generateAutonomousSignals(pwaConfig, timeframe = "M1", forceRefresh = false) {
  if (!navigator.onLine) return null;

  const win = getCandleWindowInfo(timeframe);
  const cacheKey = `${win.tf}:${win.candleStartMs}:${Boolean(pwaConfig.pocketOptionEnabled)}:${Boolean(pwaConfig.forexEnabled)}`;

  if (!forceRefresh && candleCache.has(cacheKey)) {
    return candleCache.get(cacheKey);
  }

  stepAllSeries();
  const snap = getMarketSnapshot();

  // Verify any previously emitted predictions whose candle just closed
  verifyClosedPredictions(win.tf, win.candleStartMs, snap);

  const poPairs = ["EUR/USD", "GBP/USD", "USD/JPY"];
  const fxPairs = ["EUR/USD", "GBP/JPY", "XAU/USD"];

  const pocketOption = pwaConfig.pocketOptionEnabled
    ? poPairs.map((symbol) => {
        const analysis = analyzeAsset(snap[symbol], win.tf);
        return {
          marketKey: "pocket_option",
          pair: symbol,
          timeframe: win.label,
          action: analysis.action,
          entryNum: analysis.entryNum,
          decimals: analysis.decimals,
          entry: analysis.entry,
          confidence: analysis.confidence,
          quality: analysis.quality,
          reason: analysis.reason,
          time: win.candleLabel
        };
      })
    : [];

  const forex = pwaConfig.forexEnabled
    ? fxPairs.map((symbol) => {
        const analysis = analyzeAsset(snap[symbol], win.tf);
        return {
          marketKey: "forex",
          pair: symbol,
          timeframe: win.tf,
          action: analysis.action,
          entryNum: analysis.entryNum,
          decimals: analysis.decimals,
          entry: analysis.entry,
          tp: analysis.tp,
          sl: analysis.sl,
          confidence: analysis.confidence,
          quality: analysis.quality,
          reason: analysis.reason,
          time: win.candleLabel
        };
      })
    : [];

  const result = {
    timeframe: win.tf,
    candleStartMs: win.candleStartMs,
    candleLabel: win.candleLabel,
    pocketOption,
    forex,
    generatedAt: win.candleLabel,
    engine: `${win.tf} · EMA(5/12) · RSI(14) · BB`
  };

  candleCache.set(cacheKey, result);
  if (candleCache.size > 28) {
    const oldestKey = candleCache.keys().next().value;
    candleCache.delete(oldestKey);
  }

  if (!historyByTf[win.tf]) historyByTf[win.tf] = [];
  const hist = historyByTf[win.tf];
  if (!hist.some((item) => item.candleStartMs === win.candleStartMs)) {
    const newEntries = [
      ...pocketOption.map((s) => ({
        candleStartMs: win.candleStartMs,
        time: win.candleLabel,
        marketKey: "pocket_option",
        market: "Pocket Option",
        pairRaw: s.pair,
        pair: `${s.pair} (${win.tf})`,
        action: s.action,
        entryNum: s.entryNum,
        decimals: s.decimals,
        entry: s.entry,
        exit: "—",
        status: "pending",
        confidence: s.confidence
      })),
      ...forex.map((s) => ({
        candleStartMs: win.candleStartMs,
        time: win.candleLabel,
        marketKey: "forex",
        market: "Forex",
        pairRaw: s.pair,
        pair: `${s.pair} (${win.tf})`,
        action: s.action,
        entryNum: s.entryNum,
        decimals: s.decimals,
        entry: s.entry,
        exit: "—",
        status: "pending",
        confidence: s.confidence
      }))
    ];
    historyByTf[win.tf] = [...newEntries, ...hist].slice(0, 18);
  }

  return result;
}
