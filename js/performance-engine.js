/**
 * ASTRATRADE AI — Performance, Learning & Calibrated Confidence Engine
 * Tracks real outcomes (WIN / LOSS / INCONCLUSIVE) by asset, timeframe & config.
 * Never fabricates winrates or extrapolates calibrated probabilities from tiny samples.
 */

const PERF_STORAGE_KEY = "astratrade_signal_perf_v1";
const SIGNALS_CLEARED_AT_KEY = "astratrade_signals_cleared_at_v1";
const MAX_STORED_SIGNALS = 400;
export const MIN_CALIBRATION_SAMPLES = 20;

let memoryLogs = [];
let noTradeCounter = { total: 0, byReason: {} };

function hasStorage() {
  return typeof localStorage !== "undefined";
}

export function loadPerformanceLogs() {
  if (!hasStorage()) return memoryLogs;
  try {
    const raw = localStorage.getItem(PERF_STORAGE_KEY);
    if (!raw) return memoryLogs;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryLogs = parsed;
    }
  } catch {
    // Keep in-memory logs if storage is blocked
  }
  return memoryLogs;
}

function persistPerformanceLogs(logs) {
  memoryLogs = logs.slice(0, MAX_STORED_SIGNALS);
  if (!hasStorage()) return;
  try {
    localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify(memoryLogs));
  } catch {
    // Ignore storage quota issues
  }
}

export function clearMemoryPerformanceLogs() {
  memoryLogs = [];
  noTradeCounter = { total: 0, byReason: {} };
}

export function getSignalsClearedAtMs() {
  if (!hasStorage()) return 0;
  try {
    const raw = Number(localStorage.getItem(SIGNALS_CLEARED_AT_KEY) || 0);
    return Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

export function clearAllPerformanceHistory() {
  clearMemoryPerformanceLogs();
  persistPerformanceLogs([]);
  if (!hasStorage()) return;
  try {
    localStorage.setItem(SIGNALS_CLEARED_AT_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota issues
  }
}

export function recordNoTradeEvent(reasonCode = "FILTERED") {
  noTradeCounter.total += 1;
  noTradeCounter.byReason[reasonCode] = (noTradeCounter.byReason[reasonCode] || 0) + 1;
}

export function getNoTradeStats() {
  return { ...noTradeCounter, byReason: { ...noTradeCounter.byReason } };
}

/**
 * Record an emitted non-NO-TRADE signal.
 */
export function recordSignalEmission(entry) {
  if (!entry || entry.action === "NO TRADE") return null;
  const logs = loadPerformanceLogs();
  const key = `${entry.marketKey}:${entry.pairRaw}:${entry.timeframeCode}:${entry.candleStartMs}`;
  const existing = logs.find((item) => item.key === key);
  if (existing) return existing;

  const record = {
    key,
    marketKey: entry.marketKey,
    market: entry.market || (entry.marketKey === "pocket_option" ? "Pocket Option" : "Forex"),
    pairRaw: entry.pairRaw,
    pair: `${entry.pairRaw} (${entry.timeframeCode})`,
    timeframeCode: entry.timeframeCode,
    expirationSec: entry.expirationSec,
    action: entry.action,
    entryNum: entry.entryNum,
    decimals: entry.decimals || 4,
    entry: entry.entry,
    exitNum: null,
    exit: "—",
    result: "PENDING",
    technicalScore: Math.round(entry.technicalScore || 0),
    confidence: entry.confidence,
    calibrated: Boolean(entry.calibrated),
    configTag: entry.configTag || "CONFLUENCE_V2",
    candleStartMs: entry.candleStartMs,
    time: entry.time,
    emittedAt: entry.emittedAt || new Date().toISOString(),
    closedAt: null
  };

  persistPerformanceLogs([record, ...logs]);
  return record;
}

/**
 * Evaluate a pending signal using real closed-candle exit price.
 * Ties (exit === entry) or missing prices produce INCONCLUSIVE rather than guessed outcomes.
 */
export function settleSignalOutcome(recordKey, exitPrice, exitMissing = false) {
  const logs = loadPerformanceLogs();
  const target = logs.find((item) => item.key === recordKey);
  if (!target || target.result !== "PENDING") return target || null;

  if (exitMissing || !Number.isFinite(exitPrice)) {
    target.result = "INCONCLUSIVE";
    target.exit = "—";
    target.closedAt = new Date().toISOString();
    persistPerformanceLogs(logs);
    return target;
  }

  target.exitNum = exitPrice;
  target.exit = exitPrice.toFixed(target.decimals || 4);
  target.closedAt = new Date().toISOString();

  if (exitPrice === target.entryNum) {
    target.result = "INCONCLUSIVE";
  } else {
    const bullish = target.action === "BUY" || target.action === "CALL";
    const isWin = bullish ? exitPrice > target.entryNum : exitPrice < target.entryNum;
    target.result = isWin ? "WIN" : "LOSS";
  }

  persistPerformanceLogs(logs);
  return target;
}

/**
 * Merge persisted remote signal_logs (from Supabase) with local logs cleanly.
 */
export function mergeRemoteSignalLogs(remoteRows = []) {
  if (!Array.isArray(remoteRows) || remoteRows.length === 0) return;
  const clearedAt = getSignalsClearedAtMs();
  const logs = loadPerformanceLogs();
  const byKey = new Map(logs.map((item) => [item.key, item]));

  remoteRows.forEach((r) => {
    const rowTimeMs = Number(r.candleStartMs) || Date.parse(r.emittedAt || 0) || 0;
    if (clearedAt && rowTimeMs <= clearedAt) return;
    const key = `${r.marketKey}:${r.pairRaw}:${r.timeframeCode}:${r.candleStartMs}`;
    const existing = byKey.get(key);
    if (!existing || (existing.result === "PENDING" && r.result !== "PENDING")) {
      const decimals = r.pairRaw && (r.pairRaw.includes("JPY") || r.pairRaw.includes("XAU")) ? 2 : 4;
      byKey.set(key, {
        key,
        marketKey: r.marketKey,
        market: r.market || (r.marketKey === "pocket_option" ? "Pocket Option" : "Forex"),
        pairRaw: r.pairRaw,
        pair: `${r.pairRaw} (${r.timeframeCode})`,
        timeframeCode: r.timeframeCode,
        expirationSec: r.expirationSec,
        action: r.action,
        entryNum: Number(r.entryNum),
        decimals,
        entry: Number(r.entryNum).toFixed(decimals),
        exitNum: typeof r.exitNum === "number" ? r.exitNum : null,
        exit: typeof r.exitNum === "number" ? Number(r.exitNum).toFixed(decimals) : "—",
        result: r.result || "PENDING",
        technicalScore: Number(r.technicalScore || 0),
        confidence: Number(r.technicalScore || 0),
        calibrated: false,
        configTag: r.configTag || "CONFLUENCE_V2",
        candleStartMs: Number(r.candleStartMs),
        time: new Date(Number(r.candleStartMs)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        emittedAt: r.emittedAt,
        closedAt: r.closedAt || null
      });
    }
  });

  const merged = Array.from(byKey.values()).sort((a, b) => b.candleStartMs - a.candleStartMs);
  persistPerformanceLogs(merged);
}

function summarizeGroup(items) {
  const wins = items.filter((i) => i.result === "WIN").length;
  const losses = items.filter((i) => i.result === "LOSS").length;
  const inconclusive = items.filter((i) => i.result === "INCONCLUSIVE").length;
  const pending = items.filter((i) => i.result === "PENDING").length;
  const decided = wins + losses;
  const winratePct = decided > 0 ? Math.round((wins / decided) * 1000) / 10 : null;
  return { total: items.length, wins, losses, inconclusive, pending, decided, winratePct };
}

/**
 * Compute empirical performance report across assets, timeframes & technical configs.
 */
export function getPerformanceReport(logsOverride = null) {
  const logs = Array.isArray(logsOverride) ? logsOverride : loadPerformanceLogs();
  const overall = summarizeGroup(logs);

  const groupBy = (keyFn) => {
    const buckets = new Map();
    logs.forEach((item) => {
      const k = keyFn(item);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(item);
    });
    const out = {};
    buckets.forEach((items, k) => {
      out[k] = summarizeGroup(items);
    });
    return out;
  };

  const byAsset = groupBy((i) => i.pairRaw);
  const byTimeframe = groupBy((i) => i.timeframeCode);
  const byConfig = groupBy((i) => i.configTag || "CONFLUENCE_V2");

  const weakConfigs = Object.entries(byConfig)
    .filter(([, stats]) => stats.decided >= 10 && stats.winratePct !== null && stats.winratePct < 52)
    .map(([configTag, stats]) => ({ configTag, ...stats }));

  return {
    overall,
    byAsset,
    byTimeframe,
    byConfig,
    weakConfigs,
    noTradeFiltered: noTradeCounter.total
  };
}

/**
 * Calibrate technical score ONLY when sufficient real historical outcomes exist (>= 20 decided trades).
 * Uses conservative Wilson lower bound (z = 1.28) to avoid overfitting small samples.
 */
export function calibrateConfidence(technicalScore, configTag, pairRaw, timeframeCode, logsOverride = null) {
  const logs = Array.isArray(logsOverride) ? logsOverride : loadPerformanceLogs();
  const decidedAll = logs.filter((i) => i.result === "WIN" || i.result === "LOSS");
  const configSample = decidedAll.filter(
    (i) => i.configTag === configTag || (i.pairRaw === pairRaw && i.timeframeCode === timeframeCode)
  );

  const pool = configSample.length >= MIN_CALIBRATION_SAMPLES ? configSample : decidedAll;
  if (pool.length < MIN_CALIBRATION_SAMPLES) {
    return {
      score: Math.round(technicalScore),
      calibrated: false,
      winratePct: null,
      sampleSize: pool.length,
      label: `Score technique ${Math.round(technicalScore)}/100 (non calibré · ${pool.length}/${MIN_CALIBRATION_SAMPLES} obs.)`
    };
  }

  const wins = pool.filter((i) => i.result === "WIN").length;
  const n = pool.length;
  const p = wins / n;
  const z = 1.28;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  const wilsonLowerPct = Math.round(Math.max(0, ((center - margin) / denom) * 1000)) / 10;
  const empiricalPct = Math.round(p * 1000) / 10;

  return {
    score: Math.round(wilsonLowerPct),
    calibrated: true,
    winratePct: empiricalPct,
    wilsonLowerPct,
    sampleSize: n,
    label: `Calibré : ${empiricalPct}% réel (borne prudente ${wilsonLowerPct}% · n=${n})`
  };
}
