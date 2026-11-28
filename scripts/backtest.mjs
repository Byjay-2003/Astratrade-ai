/**
 * ASTRATRADE AI — Phase 6 Out-of-Sample Backtest & Validation Suite
 * Compares the legacy forced-signal logic against the new multi-factor OHLC engine,
 * including Pocket Option 82% payout break-even simulation and strict safety gates.
 *
 * Run with: node scripts/backtest.mjs
 */

import { analyzeOhlcCandles, TIMEFRAMES } from "../js/ai-engine.js";
import {
  calibrateConfidence,
  clearMemoryPerformanceLogs,
  getPerformanceReport,
  recordSignalEmission,
  settleSignalOutcome
} from "../js/performance-engine.js";

// Deterministic PRNG (Mulberry32) strictly for repeatable offline backtest benchmark regimes
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateMultiRegimeOhlc(count = 640, seed = 20261128) {
  const rng = createRng(seed);
  const bars = [];
  let price = 1.085;
  const startMs = Date.UTC(2026, 9, 1, 8, 0, 0);

  for (let i = 0; i < count; i++) {
    const phase = Math.floor(i / 45) % 5;
    let drift = 0;
    let vol = 0.00028;
    let wickBias = 1.0;

    if (phase === 0) {
      // Moderate noisy bullish trend (realistic pullback oscillations)
      drift = 0.00012;
      vol = 0.00032;
    } else if (phase === 1) {
      // Tight noisy consolidation (whipsaw range)
      drift = (i % 2 === 0 ? 1 : -1) * 0.00009;
      vol = 0.00012;
    } else if (phase === 2) {
      // Fake breakout / spike-and-reverse volatility regime
      drift = i % 10 === 0 ? 0.00095 : i % 10 === 1 ? -0.0009 : -0.00004;
      vol = i % 10 === 0 ? 0.00095 : 0.00036;
      wickBias = i % 10 === 0 ? 2.6 : 1.0;
    } else if (phase === 3) {
      // Moderate noisy bearish trend
      drift = -0.00012;
      vol = 0.00032;
    } else {
      // Choppy mean-reverting noise
      drift = Math.sin(i * 0.65) * 0.00018;
      vol = 0.00026;
    }

    const noise = (rng() - 0.5) * vol;
    const open = price;
    let close = Math.max(0.5, open + drift + noise);

    // Occasional fake-out rejection candle
    let high = Math.max(open, close) + rng() * vol * 0.7 * wickBias;
    let low = Math.min(open, close) - rng() * vol * 0.7 * wickBias;
    if (phase === 2 && i % 10 === 0) {
      high = open + vol * 1.9;
      close = open - vol * 0.15;
      low = close - vol * 0.2;
    }

    bars.push({
      time: startMs + i * 60_000,
      open: Number(open.toFixed(5)),
      high: Number(high.toFixed(5)),
      low: Number(low.toFixed(5)),
      close: Number(close.toFixed(5))
    });
    price = close;
  }
  return bars;
}

function aggregateHtf(m1Bars, factor = 5) {
  const out = [];
  for (let i = 0; i + factor <= m1Bars.length; i += factor) {
    const chunk = m1Bars.slice(i, i + factor);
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

// Legacy naive engine replica (from Phase 1 audit) for A/B comparison
function legacyForcedSignal(closes) {
  const ema = (vals, p) => {
    const k = 2 / (p + 1);
    let e = vals[0];
    for (let i = 1; i < vals.length; i++) e = vals[i] * k + e * (1 - k);
    return e;
  };
  const rsiSimple = (vals) => {
    let g = 0;
    let l = 0;
    for (let i = vals.length - 14; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1];
      if (d >= 0) g += d;
      else l -= d;
    }
    return l === 0 ? 90 : 100 - 100 / (1 + g / l);
  };
  const emaFast = ema(closes.slice(-14), 5);
  const emaSlow = ema(closes.slice(-24), 12);
  const emaPrev = ema(closes.slice(-16, -2), 5);
  const rsi = rsiSimple(closes);
  const mom = closes[closes.length - 1] - closes[closes.length - 4];
  let score = 0;
  score += emaFast > emaSlow ? 1.25 : -1.25;
  score += emaFast - emaPrev > 0 ? 0.65 : -0.65;
  score += mom > 0 ? 0.75 : -0.75;
  if (rsi >= 53 && rsi <= 70) score += 0.85;
  else if (rsi <= 47 && rsi >= 30) score -= 0.85;
  else if (rsi > 75) score -= 1.1;
  else if (rsi < 25) score += 1.1;
  return score >= 0 ? "CALL" : "PUT";
}

function runBacktest() {
  const m1Bars = generateMultiRegimeOhlc(680, 20261128);
  const splitIdx = 340; // Strictly out-of-sample evaluation on indices >= 340
  const spread = 0.00004; // Realistic 0.4 pip execution friction
  const poPayout = 0.82; // 82% Pocket Option net payout per winning trade

  const legacyStats = { trades: 0, wins: 0, losses: 0, ties: 0, netUnits: 0 };
  const newStats = { totalBars: 0, trades: 0, noTrades: 0, wins: 0, losses: 0, ties: 0, netUnits: 0, reasons: {} };

  clearMemoryPerformanceLogs();

  for (let i = splitIdx; i < m1Bars.length - 1; i++) {
    const windowM1 = m1Bars.slice(i - 79, i + 1);
    const htfWindow = aggregateHtf(m1Bars.slice(Math.max(0, i - 250), i + 1), 5);
    const nextBar = m1Bars[i + 1];
    const entry = windowM1[windowM1.length - 1].close;
    const exit = nextBar.close;

    // 1. Legacy Engine (forced on every bar)
    const legAction = legacyForcedSignal(windowM1.slice(-36).map((b) => b.close));
    legacyStats.trades += 1;
    const legEntryEff = legAction === "CALL" ? entry + spread : entry - spread;
    if (exit === legEntryEff) {
      legacyStats.ties += 1;
    } else if ((legAction === "CALL" && exit > legEntryEff) || (legAction === "PUT" && exit < legEntryEff)) {
      legacyStats.wins += 1;
      legacyStats.netUnits += poPayout;
    } else {
      legacyStats.losses += 1;
      legacyStats.netUnits -= 1;
    }

    // 2. New Engine (Multi-factor + NO TRADE filter + Performance tracking)
    newStats.totalBars += 1;
    const res = analyzeOhlcCandles(windowM1, htfWindow, {
      symbol: "EUR/USD",
      decimals: 5,
      marketKey: "pocket_option",
      tfCode: "M1",
      nowMs: windowM1[windowM1.length - 1].time,
      checkFreshness: false
    });

    if (!res.isTrade) {
      newStats.noTrades += 1;
      newStats.reasons[res.rejectCode] = (newStats.reasons[res.rejectCode] || 0) + 1;
      continue;
    }

    newStats.trades += 1;
    const emitted = recordSignalEmission({
      marketKey: "pocket_option",
      pairRaw: "EUR/USD",
      timeframeCode: "M1",
      expirationSec: 60,
      action: res.action,
      entryNum: entry,
      decimals: 5,
      entry: entry.toFixed(5),
      technicalScore: res.technicalScore,
      confidence: res.confidence,
      calibrated: res.calibrated,
      configTag: res.configTag,
      candleStartMs: windowM1[windowM1.length - 1].time,
      time: "BT"
    });

    const newEntryEff = res.action === "CALL" ? entry + spread : entry - spread;
    settleSignalOutcome(emitted.key, exit, false);

    if (exit === newEntryEff) {
      newStats.ties += 1;
    } else if ((res.action === "CALL" && exit > newEntryEff) || (res.action === "PUT" && exit < newEntryEff)) {
      newStats.wins += 1;
      newStats.netUnits += poPayout;
    } else {
      newStats.losses += 1;
      newStats.netUnits -= 1;
    }
  }

  // 3. Verify Phase 3, 4, 7 strict safety invariants
  const assertNoTrade = (label, res) => {
    if (res.action !== "NO TRADE" || res.isTrade !== false) {
      throw new Error(`Safety assertion failed [${label}]: expected NO TRADE, got ${res.action}`);
    }
  };

  assertNoTrade(
    "insufficient_bars",
    analyzeOhlcCandles(m1Bars.slice(0, 20), [], { tfCode: "M1", checkFreshness: false })
  );
  assertNoTrade(
    "stale_data",
    analyzeOhlcCandles(m1Bars.slice(0, 80), [], { tfCode: "M1", nowMs: Date.now(), checkFreshness: true })
  );
  assertNoTrade(
    "otc_unsynced",
    analyzeOhlcCandles(m1Bars.slice(0, 80), [], { tfCode: "M1", checkFreshness: false, isOtc: true, otcSynchronized: false })
  );
  assertNoTrade(
    "subminute_s5",
    analyzeOhlcCandles(m1Bars.slice(0, 40), [], { tfCode: "S5", checkFreshness: false })
  );

  const uncal = calibrateConfidence(82, "TEST_SETUP", "EUR/USD", "M1", []);
  if (uncal.calibrated !== false) {
    throw new Error("Calibration check failed: expected calibrated=false for <20 samples");
  }

  const legDecided = legacyStats.wins + legacyStats.losses;
  const legWr = ((legacyStats.wins / Math.max(1, legDecided)) * 100).toFixed(1);
  const newDecided = newStats.wins + newStats.losses;
  const newWr = newDecided > 0 ? ((newStats.wins / newDecided) * 100).toFixed(1) : "0.0";
  const perfReport = getPerformanceReport();

  console.log("=== ASTRATRADE AI — PHASE 6 OUT-OF-SAMPLE BACKTEST REPORT ===");
  console.log(`Out-of-sample bars evaluated : ${newStats.totalBars} (with ${spread} spread & ${poPayout * 100}% PO payout)`);
  console.log(`Legacy Engine (forced)       : ${legacyStats.trades} trades | ${legacyStats.wins}W / ${legacyStats.losses}L | Winrate ${legWr}% | Net ${legacyStats.netUnits.toFixed(2)}u`);
  console.log(`New Engine (selective)       : ${newStats.trades} trades (${newStats.noTrades} NO TRADE filtered) | ${newStats.wins}W / ${newStats.losses}L | Winrate ${newWr}% | Net ${newStats.netUnits.toFixed(2)}u`);
  console.log("Filter rejections breakdown  :", JSON.stringify(newStats.reasons));
  console.log("Performance Engine summary   :", JSON.stringify(perfReport.overall));
  console.log("All safety & OTC/sub-minute/stale/calibration invariants: PASSED");
}

runBacktest();
