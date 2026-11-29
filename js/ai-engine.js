/**
 * ASTRATRADE AI — Multi-Factor Real OHLC Prediction & Intelligent Filter Engine
 * Phases 2, 3, 4, 5 & 7:
 *  - EMA 9 & EMA 21, Wilder RSI(14), MACD(12,26,9), Bollinger Bands(20,2), True-Range ATR(14)
 *  - Supports/Resistances, Multi-Timeframe alignment, Consolidation, Fake Breakout, Volatility & Late Entry filters
 *  - Strict NO TRADE emission whenever data is insufficient, stale, OTC-unsynchronized, or conflicting
 *  - Out-of-sample calibrated confidence (never invents winrates)
 */

import { getMarketSnapshot, getMarketFeedStatus, getServerNowMs } from "./market.js";
import {
  calibrateConfidence,
  clearAllPerformanceHistory,
  loadPerformanceLogs,
  recordNoTradeEvent,
  recordSignalEmission,
  settleSignalOutcome
} from "./performance-engine.js";

export const TIMEFRAMES = {
  S5: { code: "S5", seconds: 5, label: "S5 · 5 sec", subMinute: true },
  S10: { code: "S10", seconds: 10, label: "S10 · 10 sec", subMinute: true },
  S15: { code: "S15", seconds: 15, label: "S15 · 15 sec", subMinute: true },
  S30: { code: "S30", seconds: 30, label: "S30 · 30 sec", subMinute: true },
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

export const MIN_OHLC_BARS = 50;

const candleCache = new Map();
const lastVerificationByTf = {};

export function computeEmaSeries(values, period) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = new Array(values.length);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeWilderRsiSeries(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return [];
  const out = new Array(closes.length).fill(50);
  let gainSum = 0;
  let lossSum = 0;

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeMacd(closes, fast = 12, slow = 26, signalPeriod = 9) {
  if (!Array.isArray(closes) || closes.length < slow + signalPeriod) {
    return null;
  }
  const emaFast = computeEmaSeries(closes, fast);
  const emaSlow = computeEmaSeries(closes, slow);
  const macdSeries = closes.map((_, i) => emaFast[i] - emaSlow[i]);
  const signalSeries = computeEmaSeries(macdSeries, signalPeriod);
  const idx = closes.length - 1;
  const macdLine = macdSeries[idx];
  const signalLine = signalSeries[idx];
  const histogram = macdLine - signalLine;
  const prevHistogram = macdSeries[idx - 1] - signalSeries[idx - 1];
  return { macdLine, signalLine, histogram, prevHistogram };
}

export function computeBollinger(closes, period = 20, mult = 2) {
  if (!Array.isArray(closes) || closes.length < period) return null;
  const slice = closes.slice(-period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((sum, v) => sum + (v - middle) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = middle + mult * std;
  const lower = middle - mult * std;
  const width = upper - lower;
  const last = slice[slice.length - 1];
  const bbPos = width > 0 ? (last - lower) / width : 0.5;
  const bandwidth = middle > 0 ? width / middle : 0;
  return { upper, middle, lower, std, bbPos, bandwidth };
}

export function computeTrueRangeAtrSeries(bars, period = 14) {
  if (!Array.isArray(bars) || bars.length < period + 1) return [];
  const tr = new Array(bars.length).fill(0);
  tr[0] = Math.max(0, bars[0].high - bars[0].low);
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose)
    );
  }
  const atr = new Array(bars.length).fill(0);
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  atr[period] = sum / period;
  for (let i = period + 1; i < bars.length; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

export function findSupportResistance(bars, lookback = 35) {
  const slice = bars.slice(-lookback);
  if (slice.length < 7) return { support: null, resistance: null };
  const lastClose = slice[slice.length - 1].close;
  const swingHighs = [];
  const swingLows = [];

  for (let i = 2; i < slice.length - 2; i++) {
    const b = slice[i];
    if (b.high >= slice[i - 1].high && b.high >= slice[i - 2].high && b.high >= slice[i + 1].high && b.high >= slice[i + 2].high) {
      swingHighs.push(b.high);
    }
    if (b.low <= slice[i - 1].low && b.low <= slice[i - 2].low && b.low <= slice[i + 1].low && b.low <= slice[i + 2].low) {
      swingLows.push(b.low);
    }
  }

  const above = swingHighs.filter((h) => h >= lastClose).sort((a, b) => a - b);
  const below = swingLows.filter((l) => l <= lastClose).sort((a, b) => b - a);
  return {
    resistance: above[0] ?? Math.max(...slice.slice(0, -1).map((b) => b.high)),
    support: below[0] ?? Math.min(...slice.slice(0, -1).map((b) => b.low))
  };
}

function detectFakeBreakout(bars, sr, bb) {
  if (bars.length < 3) return { bullTrap: false, bearTrap: false };
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;

  const upperLevel = sr.resistance || (bb ? bb.upper : null);
  const lowerLevel = sr.support || (bb ? bb.lower : null);

  const bullTrap =
    Boolean(upperLevel) &&
    ((last.high > upperLevel && last.close < upperLevel && upperWick > Math.max(body * 1.35, 1e-7)) ||
      (prev.close > upperLevel && last.close < upperLevel));

  const bearTrap =
    Boolean(lowerLevel) &&
    ((last.low < lowerLevel && last.close > lowerLevel && lowerWick > Math.max(body * 1.35, 1e-7)) ||
      (prev.close < lowerLevel && last.close > lowerLevel));

  return { bullTrap, bearTrap };
}

function analyzeHigherTimeframeTrend(htfBars) {
  if (!Array.isArray(htfBars) || htfBars.length < 26) {
    return { available: false, bias: "neutral" };
  }
  const closes = htfBars.map((b) => b.close);
  const ema9 = computeEmaSeries(closes, 9);
  const ema21 = computeEmaSeries(closes, 21);
  const macd = computeMacd(closes);
  const last = closes.length - 1;
  const emaDiff = ema9[last] - ema21[last];
  const slope21 = ema21[last] - ema21[Math.max(0, last - 3)];

  let bias = "neutral";
  if (emaDiff > 0 && slope21 >= 0 && (!macd || macd.macdLine >= macd.signalLine * 0.9999 || macd.histogram >= 0)) {
    bias = "bullish";
  } else if (emaDiff < 0 && slope21 <= 0 && (!macd || macd.macdLine <= macd.signalLine * 1.0001 || macd.histogram <= 0)) {
    bias = "bearish";
  }
  return { available: true, bias };
}

function makeNoTradeResult(symbol, decimals, marketKey, tfCode, rejectCode, reasonText, telemetry = null) {
  return {
    symbol,
    decimals,
    marketKey,
    timeframe: tfCode,
    action: "NO TRADE",
    isTrade: false,
    rejectCode,
    confidence: 0,
    technicalScore: 0,
    calibrated: false,
    calibrationLabel: "Filtré (NO TRADE)",
    configTag: rejectCode,
    reason: reasonText,
    entryNum: null,
    entry: "—",
    tp: "—",
    sl: "—",
    telemetry
  };
}

/**
 * Pure multi-factor OHLC technical analysis + intelligent NO TRADE filter.
 * Used identically in live UI and historical out-of-sample backtesting.
 */
export function analyzeOhlcCandles(primaryBars, htfBars, opts = {}) {
  const {
    symbol = "EUR/USD",
    decimals = 4,
    marketKey = "forex",
    tfCode = "M1",
    nowMs = Date.now(),
    checkFreshness = true,
    isOtc = false,
    otcSynchronized = false,
    strictMode = true,
    selectivityMode = null,
    historicalLogs = null
  } = opts;

  const mode =
    selectivityMode === "permissive20" || selectivityMode === "active50" || selectivityMode === "strict"
      ? selectivityMode
      : strictMode
        ? "strict"
        : "active50";
  const isStrict = mode === "strict";
  const isPermissive20 = mode === "permissive20";

  const tfDef = TIMEFRAMES[tfCode] || TIMEFRAMES.M1;

  if (isOtc && !otcSynchronized) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "OTC_UNSYNCHRONIZED",
      "NO TRADE · Actif OTC Pocket Option bloqué : données OTC propriétaires non synchronisées."
    );
  }

  if (tfDef.subMinute && (!Array.isArray(primaryBars) || primaryBars.length < MIN_OHLC_BARS)) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "SUBMINUTE_UNSUPPORTED",
      `NO TRADE · Données tick-par-tick ${tfCode} indisponibles sur la source connectée.`
    );
  }

  if (!Array.isArray(primaryBars) || primaryBars.length < MIN_OHLC_BARS) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "INSUFFICIENT_DATA",
      `NO TRADE · Historique OHLC insuffisant (${primaryBars ? primaryBars.length : 0}/${MIN_OHLC_BARS} bougies requises).`
    );
  }

  const lastBar = primaryBars[primaryBars.length - 1];
  const prevBar = primaryBars[primaryBars.length - 2];

  const closes = primaryBars.map((b) => b.close);
  const ema9Series = computeEmaSeries(closes, 9);
  const ema21Series = computeEmaSeries(closes, 21);
  const rsiSeries = computeWilderRsiSeries(closes, 14);
  const atrSeries = computeTrueRangeAtrSeries(primaryBars, 14);
  const macd = computeMacd(closes, 12, 26, 9);
  const bb = computeBollinger(closes, 20, 2);
  const sr = findSupportResistance(primaryBars, 35);
  const traps = detectFakeBreakout(primaryBars, sr, bb);
  const htf = analyzeHigherTimeframeTrend(htfBars);

  const idx = primaryBars.length - 1;
  const ema9 = ema9Series[idx];
  const ema21 = ema21Series[idx];
  const prevEma9 = ema9Series[idx - 1];
  const prevEma21 = ema21Series[idx - 1];
  const rsi = rsiSeries[idx] ?? 50;
  const prevRsi = rsiSeries[idx - 1] ?? 50;
  const atr = atrSeries[idx] || 0;
  const avgAtr =
    atrSeries.slice(-20).reduce((s, v) => s + v, 0) / Math.max(1, Math.min(20, atrSeries.length));
  const atrRatio = avgAtr > 0 ? atr / avgAtr : 1;

  const telemetry = {
    lastClose: lastBar.close,
    decimals,
    ema9,
    ema21,
    rsi,
    macdHist: macd ? macd.histogram : 0,
    atr,
    atrRatio,
    support: sr.support,
    resistance: sr.resistance,
    htfBias: htf.available ? htf.bias : "neutral"
  };

  if (checkFreshness) {
    const maxStaleMs = Math.max(tfDef.seconds * 6, 900) * 1000;
    const ageMs = nowMs - lastBar.time;
    if (!Number.isFinite(lastBar.time) || ageMs > maxStaleMs) {
      return makeNoTradeResult(
        symbol,
        decimals,
        marketKey,
        tfCode,
        "STALE_DATA",
        "NO TRADE · Marché fermé ou bougies expirées (utilisez BTC/USD 24/7 le week-end).",
        telemetry
      );
    }
  }

  if (!bb || !macd || atr <= 0) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "ZERO_VOLATILITY",
      "NO TRADE · Volatilité nulle ou calcul indicateurs incomplet.",
      telemetry
    );
  }

  // Filter 1: Excessive volatility spike or anomalous candle
  const lastRange = lastBar.high - lastBar.low;
  const maxAtrSpike = isPermissive20 ? 2.8 : isStrict ? 1.85 : 2.2;
  if (atrRatio > maxAtrSpike || lastRange > atr * (isPermissive20 ? 3.5 : 2.5)) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "EXCESSIVE_VOLATILITY",
      `NO TRADE · Volatilité excessive (ATR×${atrRatio.toFixed(2)}) — risque de mèche/slippage élevé.`,
      telemetry
    );
  }

  // Filter 2: Consolidation / tight range (skipped in permissive >=20% mode so live signals still appear)
  const emaSpreadAtr = Math.abs(ema9 - ema21) / atr;
  const flatThreshold = Math.max(0.00018, (atr / lastBar.close) * 0.9);
  if (
    !isPermissive20 &&
    ((bb.bandwidth < flatThreshold && emaSpreadAtr < 0.22) ||
      (bb.bandwidth < flatThreshold * 1.25 && emaSpreadAtr < 0.12))
  ) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "CONSOLIDATION",
      "NO TRADE · Marché en consolidation / range serré (tendance absente).",
      telemetry
    );
  }

  // Multi-factor scoring: Strict requires active EMA slope + full momentum; active50 allows gentle pullbacks; permissive20 gives >=20% bias
  const emaCrossUp = prevEma9 <= prevEma21 && ema9 > ema21;
  const emaCrossDown = prevEma9 >= prevEma21 && ema9 < ema21;
  const emaBullActive = ema9 > ema21 && ema9 >= prevEma9 && ema21 >= prevEma21 * 0.99999;
  const emaBearActive = ema9 < ema21 && ema9 <= prevEma9 && ema21 <= prevEma21 * 1.00001;

  const emaBullPts = emaCrossUp ? 28 : emaBullActive ? 26 : !isStrict && ema9 > ema21 ? 18 : 0;
  const emaBearPts = emaCrossDown ? 28 : emaBearActive ? 26 : !isStrict && ema9 < ema21 ? 18 : 0;

  const macdBullPts =
    macd.macdLine > macd.signalLine && macd.histogram > 0 && macd.histogram >= macd.prevHistogram * 0.9
      ? 22
      : macd.macdLine > macd.signalLine && macd.histogram > 0
        ? 14
        : macd.histogram > 0
          ? 8
          : isPermissive20 && macd.histogram >= macd.prevHistogram
            ? 6
            : 0;
  const macdBearPts =
    macd.macdLine < macd.signalLine && macd.histogram < 0 && macd.histogram <= macd.prevHistogram * 0.9
      ? 22
      : macd.macdLine < macd.signalLine && macd.histogram < 0
        ? 14
        : macd.histogram < 0
          ? 8
          : isPermissive20 && macd.histogram <= macd.prevHistogram
            ? 6
            : 0;

  const rsiBullPts =
    rsi >= 51 && rsi <= 67 && rsi >= prevRsi - 1.5
      ? 18
      : !isStrict && rsi >= 48 && rsi <= 69
        ? 12
        : isPermissive20 && rsi > 50
          ? 8
          : 0;
  const rsiBearPts =
    rsi <= 49 && rsi >= 33 && rsi <= prevRsi + 1.5
      ? 18
      : !isStrict && rsi <= 52 && rsi >= 31
        ? 12
        : isPermissive20 && rsi < 50
          ? 8
          : 0;

  const priceBullPts =
    lastBar.close > ema21 && lastBar.close >= prevBar.close
      ? 14
      : !isStrict && lastBar.close > ema21
        ? 8
        : isPermissive20 && lastBar.close > ema9
          ? 6
          : 0;
  const priceBearPts =
    lastBar.close < ema21 && lastBar.close <= prevBar.close
      ? 14
      : !isStrict && lastBar.close < ema21
        ? 8
        : isPermissive20 && lastBar.close < ema9
          ? 6
          : 0;

  const bullScoreParts = [
    emaBullPts,
    macdBullPts,
    rsiBullPts,
    priceBullPts,
    htf.bias === "bullish" ? 20 : htf.bias === "neutral" ? 8 : 0
  ];
  const bearScoreParts = [
    emaBearPts,
    macdBearPts,
    rsiBearPts,
    priceBearPts,
    htf.bias === "bearish" ? 20 : htf.bias === "neutral" ? 8 : 0
  ];

  const bullScore = bullScoreParts.reduce((a, b) => a + b, 0);
  const bearScore = bearScoreParts.reduce((a, b) => a + b, 0);
  const isBullish =
    bullScore !== bearScore
      ? bullScore > bearScore
      : lastBar.close !== lastBar.open
        ? lastBar.close > lastBar.open
        : ema9 >= ema21;
  const htfOpposes =
    htf.available &&
    ((isBullish && htf.bias === "bearish") || (!isBullish && htf.bias === "bullish"));
  const htfAligned = htf.available && htf.bias === (isBullish ? "bullish" : "bearish");

  // Filter 3: Multi-timeframe consistency (enforced in strict & active50)
  if (!isPermissive20 && htfOpposes) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "MTF_CONTRADICTION",
      `NO TRADE · Contre-tendance multi-timeframe (${tfCode} vs tendance supérieure ${htf.bias}).`,
      telemetry
    );
  }

  const minRequiredScore = isPermissive20 ? 20 : isStrict ? (htfAligned ? 76 : 82) : 52;
  const minSpread = isPermissive20 ? 2 : isStrict ? 26 : 12;
  const topScore = isBullish ? bullScore : bearScore;

  if (topScore < minRequiredScore || (!isPermissive20 && Math.abs(bullScore - bearScore) < minSpread)) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "LOW_CONFLUENCE",
      `NO TRADE · Confluence insuffisante (${Math.max(bullScore, bearScore)}/${minRequiredScore} requis · Haussier ${bullScore} / Baissier ${bearScore}).`,
      telemetry
    );
  }

  const technicalScore = Math.min(100, topScore);

  // Filter 4: Fake breakout rejection (enforced in strict & active50)
  if (!isPermissive20 && ((isBullish && traps.bullTrap) || (!isBullish && traps.bearTrap))) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "FAKE_BREAKOUT",
      "NO TRADE · Faux breakout / rejet détecté sur résistance/support.",
      telemetry
    );
  }

  // Filter 5: Late entry & Support/Resistance proximity check (enforced in strict & active50)
  const distFromEma9Atr = Math.abs(lastBar.close - ema9) / atr;
  if (
    !isPermissive20 &&
    (distFromEma9Atr > 1.9 ||
      (isBullish && (rsi > 71 || (bb.bbPos > 0.97 && distFromEma9Atr > 1.4))) ||
      (!isBullish && (rsi < 29 || (bb.bbPos < 0.03 && distFromEma9Atr > 1.4))))
  ) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "LATE_ENTRY",
      `NO TRADE · Entrée tardive / sur-extension (RSI ${Math.round(rsi)} · écart EMA9 ${distFromEma9Atr.toFixed(1)}×ATR).`,
      telemetry
    );
  }

  const minSrDist = isStrict ? atr * 0.65 : atr * 0.45;
  if (!isPermissive20 && isBullish && sr.resistance && sr.resistance - lastBar.close < minSrDist && lastBar.close < sr.resistance) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "RESISTANCE_PROXIMITY",
      `NO TRADE · Prix bloqué juste sous une résistance majeure (< ${isStrict ? "0.65" : "0.45"}×ATR).`,
      telemetry
    );
  }
  if (!isPermissive20 && !isBullish && sr.support && lastBar.close - sr.support < minSrDist && lastBar.close > sr.support) {
    return makeNoTradeResult(
      symbol,
      decimals,
      marketKey,
      tfCode,
      "SUPPORT_PROXIMITY",
      `NO TRADE · Prix bloqué juste au-dessus d’un support majeur (< ${isStrict ? "0.65" : "0.45"}×ATR).`,
      telemetry
    );
  }

  const action =
    marketKey === "pocket_option"
      ? isBullish
        ? "CALL"
        : "PUT"
      : isBullish
        ? "BUY"
        : "SELL";

  const configTag = emaCrossUp || emaCrossDown
    ? "EMA9_21_CROSS_MACD_MTF"
    : "EMA9_21_TREND_MACD_RSI";

  const calibration = calibrateConfidence(technicalScore, configTag, symbol, tfCode, historicalLogs);
  const entry = lastBar.close;
  const slDist = Math.max(atr * 1.4, entry * 0.0005);
  const tpDist = Math.max(atr * 2.3, slDist * 1.65);
  const tp = isBullish ? entry + tpDist : entry - tpDist;
  const sl = isBullish ? entry - slDist : entry + slDist;

  const mtfTag = htf.available ? `MTF ${htf.bias}` : "MTF n/a";
  const strengthNote = technicalScore < 52 ? " · ⚠ Confluence faible (prudence)" : "";
  const reason = `EMA9${isBullish ? ">" : "<"}EMA21 · MACD · RSI ${Math.round(rsi)} · ${mtfTag} · ${calibration.label}${strengthNote}`;

  return {
    symbol,
    decimals,
    marketKey,
    timeframe: tfCode,
    isTrade: true,
    isBullish,
    action,
    confidence: calibration.score,
    technicalScore,
    calibrated: calibration.calibrated,
    calibrationLabel: calibration.label,
    configTag,
    reason,
    entryNum: entry,
    entry: entry.toFixed(decimals),
    tp: tp.toFixed(decimals),
    sl: sl.toFixed(decimals),
    telemetry
  };
}

/**
 * Compute 1-minute automatic prediction cycle and 30-second start/entry countdown
 * synchronized to the server UTC clock.
 */
export function getPredictionTimingInfo() {
  const now = getServerNowMs();
  const cycleMs = 60_000;
  const cycleStartMs = Math.floor(now / cycleMs) * cycleMs;
  const nextCycleMs = cycleStartMs + cycleMs;
  const elapsedSec = Math.max(0, Math.min(59, Math.floor((now - cycleStartMs) / 1000)));
  const entryRemainingSec = Math.max(0, 30 - elapsedSec);
  const nextPredictionSec = Math.max(1, 60 - elapsedSec);
  const pad = (n) => String(n).padStart(2, "0");

  return {
    cycleStartMs,
    nextCycleMs,
    elapsedSec,
    inEntryWindow: entryRemainingSec > 0,
    entryRemainingSec,
    nextPredictionSec,
    entryTimerText: `00:${pad(entryRemainingSec)}`,
    nextPredictionText: `00:${pad(nextPredictionSec)}`,
    emittedTimeText: new Date(cycleStartMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    })
  };
}

/**
 * Compute candle window and live countdown for any supported trading timeframe (S5..D1).
 */
export function getCandleWindowInfo(timeframe = "M1") {
  const tfDef = TIMEFRAMES[timeframe] || TIMEFRAMES.M1;
  const periodSec = tfDef.seconds;
  const periodMs = periodSec * 1000;
  const now = getServerNowMs();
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
  if (typeof window === "undefined") return;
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

export function clearClientPredictionHistory() {
  clearAllPerformanceHistory();
  Object.keys(lastVerificationByTf).forEach((k) => {
    delete lastVerificationByTf[k];
  });
  candleCache.clear();
}

export function getSignalHistory(timeframe = "M1", marketFilter = "all", pairFilter = "all") {
  const tf = (TIMEFRAMES[timeframe] || TIMEFRAMES.M1).code;
  const list = loadPerformanceLogs().filter((item) => item.timeframeCode === tf);
  return list
    .filter((item) => {
      const matchMarket = marketFilter === "all" || item.marketKey === marketFilter;
      const matchPair = pairFilter === "all" || item.pairRaw === pairFilter;
      return matchMarket && matchPair;
    })
    .slice(0, 20);
}

export function getLastVerification(timeframe = "M1", marketFilter = "all", pairFilter = "all") {
  const list = getSignalHistory(timeframe, marketFilter, pairFilter);
  const closed = list.filter(
    (item) => item.result === "WIN" || item.result === "LOSS" || item.result === "INCONCLUSIVE"
  );
  if (closed.length > 0) return closed[0];
  const tf = (TIMEFRAMES[timeframe] || TIMEFRAMES.M1).code;
  return lastVerificationByTf[tf] || null;
}

function verifyClosedPredictions(tfCode, currentCandleStartMs, snap, onSettle = null, nowMs = getServerNowMs()) {
  const pending = loadPerformanceLogs().filter(
    (item) =>
      item.timeframeCode === tfCode &&
      item.result === "PENDING" &&
      nowMs >= item.candleStartMs + item.expirationSec * 1000
  );
  let latestClosed = null;

  pending.forEach((item) => {
    const asset = snap[item.pairRaw];
    const bars = asset?.bars || [];
    const targetExitMs = item.candleStartMs + item.expirationSec * 1000;
    const exactExitBar = bars.find((b) => b.time >= targetExitMs);
    const prevClosedBar = bars.find((b) => b.time === item.candleStartMs);
    let exitPrice = null;

    if (exactExitBar && exactExitBar.time === targetExitMs && Number.isFinite(exactExitBar.open)) {
      exitPrice = exactExitBar.open;
    } else if (exactExitBar && Number.isFinite(exactExitBar.close)) {
      exitPrice = exactExitBar.close;
    } else if (prevClosedBar && asset?.lastTimeMs > targetExitMs && Number.isFinite(prevClosedBar.close)) {
      exitPrice = prevClosedBar.close;
    }

    if (exitPrice === null) {
      // Wait up to 3 minutes for delayed bar before marking INCONCLUSIVE
      if (nowMs <= targetExitMs + 180_000) return;
      const settled = settleSignalOutcome(item.key, null, true);
      if (settled) {
        if (!latestClosed) latestClosed = settled;
        if (typeof onSettle === "function") onSettle(settled);
      }
      return;
    }

    const settled = settleSignalOutcome(item.key, exitPrice, false);
    if (settled) {
      if (!latestClosed) latestClosed = settled;
      if (typeof onSettle === "function") onSettle(settled);
    }
  });

  if (latestClosed) {
    lastVerificationByTf[tfCode] = latestClosed;
  }
}

/**
 * Generate real OHLC-driven signals per candle.
 * Enforces NO TRADE / blocked state whenever real-time feed is absent, stale, sub-minute, or OTC.
 */
export function generateAutonomousSignals(pwaConfig, timeframe = "M1", forceRefresh = false, hooks = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;

  const win = getCandleWindowInfo(timeframe);
  const timing = getPredictionTimingInfo();
  const feedStatus = getMarketFeedStatus();
  const snap = getMarketSnapshot(win.tf);
  const nowMs = getServerNowMs();

  if (feedStatus.dataReliable) {
    verifyClosedPredictions(win.tf, win.candleStartMs, snap, hooks.onSignalSettled, nowMs);
  }

  const onlyMarket =
    hooks.marketFilter === "pocket_option" || hooks.marketFilter === "forex"
      ? hooks.marketFilter
      : null;
  const onlyPair = hooks.pairFilter && hooks.pairFilter !== "all" ? hooks.pairFilter : null;
  const selectivityMode =
    hooks.selectivityMode || (hooks.strictMode === false ? "active50" : "strict");

  const cacheKey = `${win.tf}:${win.candleStartMs}:${timing.cycleStartMs}:${onlyMarket || "all"}:${onlyPair || "all"}:${Boolean(pwaConfig.pocketOptionEnabled)}:${Boolean(pwaConfig.forexEnabled)}:${selectivityMode}:${feedStatus.fetchedAt || "none"}`;
  if (!forceRefresh && candleCache.has(cacheKey)) {
    return candleCache.get(cacheKey);
  }

  const allRealPairs = [
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "EUR/JPY",
    "GBP/JPY",
    "AUD/USD",
    "USD/CAD",
    "USD/CHF",
    "EUR/GBP",
    "XAU/USD",
    "BTC/USD",
    "ETH/USD",
    "SOL/USD",
    "LTC/USD",
    "XRP/USD",
    "ADA/USD",
    "AVAX/USD",
    "LINK/USD",
    "DOT/USD",
    "DOGE/USD"
  ];
  const ASSET_DECIMALS = {
    "EUR/USD": 4, "GBP/USD": 4, "USD/JPY": 2, "EUR/JPY": 2, "GBP/JPY": 2,
    "AUD/USD": 4, "USD/CAD": 4, "USD/CHF": 4, "EUR/GBP": 4, "XAU/USD": 2,
    "BTC/USD": 2, "ETH/USD": 2, "SOL/USD": 2, "LTC/USD": 2,
    "XRP/USD": 4, "ADA/USD": 4, "AVAX/USD": 3, "LINK/USD": 3, "DOT/USD": 4, "DOGE/USD": 5
  };
  const poPairs = onlyMarket === "forex" ? [] : onlyPair ? [onlyPair] : allRealPairs;
  const fxPairs = onlyMarket === "pocket_option" ? [] : onlyPair ? [onlyPair] : allRealPairs;

  const evaluatePair = (symbol, marketKey, isOtc = false) => {
    const fallbackDec = ASSET_DECIMALS[symbol] ?? 4;
    if (!feedStatus.dataReliable) {
      const reason =
        feedStatus.reason ||
        "NO TRADE · Flux de marché temps réel non synchronisé.";
      recordNoTradeEvent("DATA_UNSYNCHRONIZED");
      return makeNoTradeResult(
        symbol,
        fallbackDec,
        marketKey,
        win.tf,
        "DATA_UNSYNCHRONIZED",
        reason
      );
    }

    const asset = snap[symbol];
    const analysis = analyzeOhlcCandles(asset?.bars || [], asset?.htfBars || [], {
      symbol,
      decimals: asset?.decimals ?? fallbackDec,
      marketKey,
      tfCode: win.tf,
      nowMs,
      checkFreshness: true,
      isOtc,
      strictMode: selectivityMode === "strict",
      selectivityMode,
      otcSynchronized: Boolean(feedStatus.otcAvailable)
    });

    if (!analysis.isTrade) {
      recordNoTradeEvent(analysis.rejectCode);
    }
    return analysis;
  };

  const pocketOption = pwaConfig.pocketOptionEnabled
    ? poPairs.map((symbol) => {
      const analysis = evaluatePair(symbol, "pocket_option", false);
      return {
        ...analysis,
        pair: symbol,
        timeframe: win.label,
        timeframeCode: win.tf,
        expirationSec: win.periodSec,
        candleStartMs: win.candleStartMs,
        minuteBucket: timing.cycleStartMs,
        emittedTime: timing.emittedTimeText,
        time: win.candleLabel
      };
    })
    : [];

  const forex = pwaConfig.forexEnabled
    ? fxPairs.map((symbol) => {
      const analysis = evaluatePair(symbol, "forex", false);
      return {
        ...analysis,
        pair: symbol,
        timeframe: win.tf,
        timeframeCode: win.tf,
        expirationSec: win.periodSec,
        candleStartMs: win.candleStartMs,
        minuteBucket: timing.cycleStartMs,
        emittedTime: timing.emittedTimeText,
        time: win.candleLabel
      };
    })
    : [];

  // Persist real trade emissions (never persist NO TRADE as an active trade)
  [...pocketOption, ...forex].forEach((sig) => {
    if (sig.isTrade) {
      const emitted = recordSignalEmission({
        marketKey: sig.marketKey,
        market: sig.marketKey === "pocket_option" ? "Pocket Option" : "Forex",
        pairRaw: sig.symbol,
        timeframeCode: win.tf,
        expirationSec: win.periodSec,
        action: sig.action,
        entryNum: sig.entryNum,
        decimals: sig.decimals,
        entry: sig.entry,
        technicalScore: sig.technicalScore,
        confidence: sig.confidence,
        calibrated: sig.calibrated,
        configTag: sig.configTag,
        candleStartMs: win.candleStartMs,
        time: win.candleLabel
      });
      if (emitted && typeof hooks.onSignalEmitted === "function") {
        hooks.onSignalEmitted(emitted);
      }
    }
  });

  const result = {
    timeframe: win.tf,
    candleStartMs: win.candleStartMs,
    candleLabel: win.candleLabel,
    minuteBucket: timing.cycleStartMs,
    emittedTime: timing.emittedTimeText,
    dataReliable: feedStatus.dataReliable,
    marketOpen: feedStatus.marketOpen,
    feedReason: feedStatus.reason,
    otcBlockReason: feedStatus.otcBlockReason,
    pocketOption,
    forex,
    generatedAt: win.candleLabel,
    engine: `${win.tf} · OHLC Réel · EMA(9/21) · MACD · RSI · BB · ATR`
  };

  candleCache.set(cacheKey, result);
  if (candleCache.size > 28) {
    const oldestKey = candleCache.keys().next().value;
    candleCache.delete(oldestKey);
  }

  return result;
}
