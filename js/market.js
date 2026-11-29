/**
 * ASTRATRADE AI — Real-Time Market Store & Chart Renderer
 * STRICT REAL-DATA POLICY:
 * - Zero Math.random(), zero Math.sin(), zero simulated price ticks.
 * - Zero Frankfurter daily ECB rates.
 * - Displays ONLY verified real-time OHLC candles provided by the server feed.
 */

const ASSETS = {
  "EUR/USD": { symbol: "EUR/USD", decimals: 4, tag: "Forex · EUR/USD" },
  "GBP/USD": { symbol: "GBP/USD", decimals: 4, tag: "Forex · GBP/USD" },
  "USD/JPY": { symbol: "USD/JPY", decimals: 2, tag: "Forex · USD/JPY" },
  "EUR/JPY": { symbol: "EUR/JPY", decimals: 2, tag: "Forex · EUR/JPY" },
  "GBP/JPY": { symbol: "GBP/JPY", decimals: 2, tag: "Forex · GBP/JPY" },
  "AUD/USD": { symbol: "AUD/USD", decimals: 4, tag: "Forex · AUD/USD" },
  "USD/CAD": { symbol: "USD/CAD", decimals: 4, tag: "Forex · USD/CAD" },
  "USD/CHF": { symbol: "USD/CHF", decimals: 4, tag: "Forex · USD/CHF" },
  "EUR/GBP": { symbol: "EUR/GBP", decimals: 4, tag: "Forex · EUR/GBP" },
  "XAU/USD": { symbol: "XAU/USD", decimals: 2, tag: "Or · XAU/USD" },
  "BTC/USD": { symbol: "BTC/USD", decimals: 2, tag: "Crypto 24/7 · BTC/USD" },
  "ETH/USD": { symbol: "ETH/USD", decimals: 2, tag: "Crypto 24/7 · ETH/USD" },
  "SOL/USD": { symbol: "SOL/USD", decimals: 2, tag: "Crypto 24/7 · SOL/USD" },
  "LTC/USD": { symbol: "LTC/USD", decimals: 2, tag: "Crypto 24/7 · LTC/USD" },
  "XRP/USD": { symbol: "XRP/USD", decimals: 4, tag: "Crypto 24/7 · XRP/USD" },
  "ADA/USD": { symbol: "ADA/USD", decimals: 4, tag: "Crypto 24/7 · ADA/USD" },
  "AVAX/USD": { symbol: "AVAX/USD", decimals: 3, tag: "Crypto 24/7 · AVAX/USD" },
  "LINK/USD": { symbol: "LINK/USD", decimals: 3, tag: "Crypto 24/7 · LINK/USD" },
  "DOT/USD": { symbol: "DOT/USD", decimals: 4, tag: "Crypto 24/7 · DOT/USD" },
  "DOGE/USD": { symbol: "DOGE/USD", decimals: 5, tag: "Crypto 24/7 · DOGE/USD" }
};

let activeSymbol = "EUR/USD";
let activeTimeframe = "M1";

const ohlcByTf = {
  M1: {},
  M5: {},
  M15: {}
};

let feedStatus = {
  dataReliable: false,
  marketOpen: false,
  marketOpenBySymbol: {},
  serverTimeMs: null,
  clientSyncAtMs: null,
  source: "none",
  reason: "En attente de synchronisation du flux marché temps réel.",
  fetchedAt: null,
  timeframe: "M1",
  otcAvailable: false,
  otcBlockReason: "Actifs OTC Pocket Option bloqués (aucune source OTC propriétaire synchronisée)."
};

/**
 * Store verified OHLC candles returned by the server edge function.
 */
export function setRealMarketFeed(feedPayload) {
  if (!feedPayload || typeof feedPayload !== "object") return;

  const parsedFetchedMs = feedPayload.fetchedAt ? Date.parse(feedPayload.fetchedAt) : NaN;
  const serverTimeMs = Number.isFinite(feedPayload.serverTimeMs)
    ? feedPayload.serverTimeMs
    : Number.isFinite(parsedFetchedMs)
      ? parsedFetchedMs
      : null;

  feedStatus = {
    dataReliable: Boolean(feedPayload.dataReliable),
    marketOpen: Boolean(feedPayload.marketOpen),
    marketOpenBySymbol: feedPayload.marketOpenBySymbol || {},
    serverTimeMs,
    clientSyncAtMs: serverTimeMs ? Date.now() : null,
    source: feedPayload.source || "none",
    reason: feedPayload.reason || "",
    fetchedAt: feedPayload.fetchedAt || new Date().toISOString(),
    timeframe: feedPayload.timeframe || activeTimeframe,
    timeframeSeconds: feedPayload.timeframeSeconds || 60,
    htfInterval: feedPayload.htfInterval || null,
    subMinuteUnsupported: Boolean(feedPayload.subMinuteUnsupported),
    otcAvailable: Boolean(feedPayload.otcAvailable),
    otcBlockReason:
      feedPayload.otcBlockReason ||
      "Actifs OTC Pocket Option bloqués (aucune source OTC propriétaire synchronisée)."
  };

  if (feedPayload.candles && typeof feedPayload.candles === "object") {
    const tfKey = feedStatus.timeframe;
    ohlcByTf[tfKey] = { ...feedPayload.candles };
    if (tfKey === "M1" || tfKey === "M5" || tfKey === "M15") {
      ohlcByTf[tfKey] = { ...feedPayload.candles };
    }
  }
  if (feedPayload.htfCandles && typeof feedPayload.htfCandles === "object") {
    ohlcByTf[`HTF:${feedStatus.timeframe}`] = { ...feedPayload.htfCandles };
  }
}

export function getMarketFeedStatus() {
  return { ...feedStatus };
}

/**
 * Return server-synchronized UTC epoch ms so local PC/phone clock skew never breaks candle freshness.
 */
export function getServerNowMs() {
  if (Number.isFinite(feedStatus.serverTimeMs) && Number.isFinite(feedStatus.clientSyncAtMs)) {
    return feedStatus.serverTimeMs + Math.max(0, Date.now() - feedStatus.clientSyncAtMs);
  }
  return Date.now();
}

export function getOhlcSeries(symbol, timeframe = activeTimeframe) {
  const tfMap = ohlcByTf[timeframe] || ohlcByTf[feedStatus.timeframe] || {};
  return Array.isArray(tfMap[symbol]) ? tfMap[symbol] : [];
}

export function getHtfOhlcSeries(symbol, primaryTimeframe = activeTimeframe) {
  const htfMap = ohlcByTf[`HTF:${primaryTimeframe}`] || {};
  return Array.isArray(htfMap[symbol]) ? htfMap[symbol] : [];
}

export function getMarketSnapshot(timeframe = activeTimeframe) {
  const snapshot = {};
  Object.keys(ASSETS).forEach((sym) => {
    const cfg = ASSETS[sym];
    const bars = getOhlcSeries(sym, timeframe);
    const htfBars = getHtfOhlcSeries(sym, timeframe);
    const lastBar = bars.length ? bars[bars.length - 1] : null;
    snapshot[sym] = {
      symbol: cfg.symbol,
      decimals: cfg.decimals,
      bars,
      htfBars,
      lastPrice: lastBar ? lastBar.close : null,
      lastTimeMs: lastBar ? lastBar.time : null
    };
  });
  return snapshot;
}

function computeDisplayEma(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

const CANDLE_COUNT = 38;
const CHART_W = 640;
const CHART_H = 225;
const PAD_L = 10;
const PAD_R = 58;
const PAD_Y = 16;

function buildSvgChart(allBars, cfg) {
  const slice = allBars.slice(-CANDLE_COUNT);
  const offset = Math.max(0, allBars.length - slice.length);
  const fullCloses = allBars.map((b) => b.close);
  const ema9All = computeDisplayEma(fullCloses, 9).slice(offset);
  const ema21All = computeDisplayEma(fullCloses, 21).slice(offset);

  const rawMin = Math.min(...slice.map((b) => b.low));
  const rawMax = Math.max(...slice.map((b) => b.high));
  const rawSpan = rawMax - rawMin || Math.max(1e-5, rawMax * 0.001);
  const min = rawMin - rawSpan * 0.06;
  const max = rawMax + rawSpan * 0.06;
  const span = max - min || 1e-5;

  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_Y * 2;
  const stepX = plotW / Math.max(1, slice.length);
  const bodyW = Math.max(4, Math.min(12, stepX * 0.62));
  const toY = (price) => Number((CHART_H - PAD_Y - ((price - min) / span) * plotH).toFixed(1));
  const toX = (idx) => Number((PAD_L + stepX * (idx + 0.5)).toFixed(1));

  const gridLines = [0.15, 0.4, 0.65, 0.88]
    .map((f) => {
      const y = Number((PAD_Y + plotH * f).toFixed(1));
      const priceVal = (max - f * span).toFixed(cfg.decimals);
      return `<line x1="${PAD_L}" y1="${y}" x2="${CHART_W - PAD_R}" y2="${y}" stroke="#223249" stroke-opacity="0.7" stroke-dasharray="3 4"/>
        <text x="${CHART_W - PAD_R + 5}" y="${y + 3}" fill="#8ba0bd" font-size="9.5" font-family="ui-monospace,monospace">${priceVal}</text>`;
    })
    .join("");

  const ema9Path = ema9All
    .map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(v)}`)
    .join(" ");
  const ema21Path = ema21All
    .map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(v)}`)
    .join(" ");

  const candlesSvg = slice
    .map((b, idx) => {
      const cx = toX(idx);
      const isBull = b.close >= b.open;
      const col = isBull ? "#35c98b" : "#ff6878";
      const yHigh = toY(b.high);
      const yLow = toY(b.low);
      const yOpen = toY(b.open);
      const yClose = toY(b.close);
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(2, Math.abs(yClose - yOpen));
      return `<line x1="${cx}" y1="${yHigh}" x2="${cx}" y2="${yLow}" stroke="${col}" stroke-width="1.35"/>
        <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="1" fill="${col}" fill-opacity="0.92"/>`;
    })
    .join("");

  const last = slice[slice.length - 1];
  const lastY = toY(last.close);
  const lastCol = last.close >= last.open ? "#35c98b" : "#ff6878";

  return `
    <svg class="market-svg" viewBox="0 0 ${CHART_W} ${CHART_H}" preserveAspectRatio="none" role="img" aria-label="Bougies OHLC ${cfg.symbol}">
      ${gridLines}
      <path d="${ema21Path}" fill="none" stroke="#5da9e9" stroke-width="1.3" stroke-opacity="0.8"/>
      <path d="${ema9Path}" fill="none" stroke="#d9b568" stroke-width="1.4" stroke-opacity="0.9"/>
      ${candlesSvg}
      <line x1="${PAD_L}" y1="${lastY}" x2="${CHART_W - PAD_R}" y2="${lastY}" stroke="${lastCol}" stroke-width="1" stroke-dasharray="2 3" stroke-opacity="0.85"/>
      <rect x="${CHART_W - PAD_R + 2}" y="${lastY - 8}" width="${PAD_R - 4}" height="16" rx="3" fill="${lastCol}"/>
      <text x="${CHART_W - PAD_R + 5}" y="${lastY + 3.2}" fill="#080d18" font-size="9.5" font-weight="700" font-family="ui-monospace,monospace">${last.close.toFixed(cfg.decimals)}</text>
      <line class="market-crosshair" x1="-10" y1="0" x2="-10" y2="${CHART_H}" stroke="#d9b568" stroke-opacity="0.65" stroke-dasharray="3 3"/>
    </svg>
    <div class="market-tooltip hidden"></div>
  `;
}

function attachChartHover(chartBox, allBars, cfg) {
  const svg = chartBox.querySelector(".market-svg");
  const tooltip = chartBox.querySelector(".market-tooltip");
  const crosshair = chartBox.querySelector(".market-crosshair");
  if (!svg || !tooltip || !crosshair) return;

  const slice = allBars.slice(-CANDLE_COUNT);
  const plotW = CHART_W - PAD_L - PAD_R;
  const stepX = plotW / Math.max(1, slice.length);

  const updatePoint = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgPointerX = ((clientX - rect.left) / rect.width) * CHART_W;
    const rawIdx = Math.floor((svgPointerX - PAD_L) / Math.max(1, stepX));
    const idx = Math.min(slice.length - 1, Math.max(0, rawIdx));
    const pt = slice[idx];
    if (!pt) return;

    const svgX = PAD_L + stepX * (idx + 0.5);
    crosshair.setAttribute("x1", svgX.toFixed(1));
    crosshair.setAttribute("x2", svgX.toFixed(1));

    const timeStr = new Date(pt.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const d = cfg.decimals;
    tooltip.textContent = `${cfg.symbol} (${timeStr}) · O ${pt.open.toFixed(d)} · H ${pt.high.toFixed(d)} · L ${pt.low.toFixed(d)} · C ${pt.close.toFixed(d)}`;
    tooltip.classList.remove("hidden");
  };

  svg.addEventListener("mousemove", (e) => updatePoint(e.clientX));
  svg.addEventListener("touchmove", (e) => {
    if (e.touches[0]) updatePoint(e.touches[0].clientX);
  }, { passive: true });
  svg.addEventListener("mouseleave", () => {
    tooltip.classList.add("hidden");
    crosshair.setAttribute("x1", "-10");
    crosshair.setAttribute("x2", "-10");
  });
}

/**
 * Reusable real-OHLC chart renderer for Dashboard Market Watch and Dedicated Market Pages.
 */
export function renderRealChartInto(chartBox, symbol, tfKey, els = {}) {
  if (!chartBox) return;
  const cfg = ASSETS[symbol] || ASSETS["EUR/USD"];
  const { priceEl, deltaEl, tagEl, highEl, lowEl, trendEl } = els;
  const bars = getOhlcSeries(cfg.symbol, tfKey);
  const lastBarTime = bars.length ? bars[bars.length - 1].time : 0;
  const pairLive =
    feedStatus.marketOpenBySymbol && cfg.symbol in feedStatus.marketOpenBySymbol
      ? Boolean(feedStatus.marketOpenBySymbol[cfg.symbol])
      : Boolean(feedStatus.marketOpen && lastBarTime > 0);

  if (tagEl) {
    tagEl.textContent = feedStatus.dataReliable
      ? pairLive
        ? `${cfg.tag} · Bougies OHLC en direct (${feedStatus.source}) · Or: EMA9 / Bleu: EMA21`
        : `${cfg.tag} · Clôture réelle / Marché fermé (${feedStatus.source}) · Or: EMA9 / Bleu: EMA21`
      : `${cfg.tag} · Flux non synchronisé`;
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    if (priceEl) priceEl.textContent = "OFFLINE";
    if (deltaEl) {
      deltaEl.textContent = "Hors ligne";
      deltaEl.className = "status pending";
    }
    if (highEl) highEl.textContent = "—";
    if (lowEl) lowEl.textContent = "—";
    if (trendEl) {
      trendEl.textContent = "Connexion requise";
      trendEl.className = "metric";
    }
    chartBox.innerHTML = `<div class="market-offline">HORS LIGNE<br>Connexion internet requise pour afficher les bougies OHLC réelles.</div>`;
    return;
  }

  if (!feedStatus.dataReliable || bars.length < 2) {
    if (priceEl) priceEl.textContent = "—";
    if (deltaEl) {
      deltaEl.textContent = "Non synchronisé";
      deltaEl.className = "status pending";
    }
    if (highEl) highEl.textContent = "—";
    if (lowEl) lowEl.textContent = "—";
    if (trendEl) {
      trendEl.textContent = "Données requises";
      trendEl.className = "metric";
    }
    const reasonText =
      feedStatus.reason ||
      "Aucune donnée marché temps réel synchronisée pour le moment.";
    chartBox.innerHTML = `<div class="market-offline">FLUX TEMPS RÉEL BLOQUÉ<br>${reasonText}</div>`;
    return;
  }

  const slice = bars.slice(-CANDLE_COUNT);
  const first = slice[0].open;
  const last = slice[slice.length - 1].close;
  const high = Math.max(...slice.map((b) => b.high));
  const low = Math.min(...slice.map((b) => b.low));
  const pct = ((last - first) / first) * 100;
  const isUp = pct >= 0;

  if (priceEl) priceEl.textContent = last.toFixed(cfg.decimals);
  if (deltaEl) {
    deltaEl.textContent = `${isUp ? "+" : ""}${pct.toFixed(2)}%`;
    deltaEl.className = `tag ${isUp ? "" : "sell"}`;
  }
  if (highEl) highEl.textContent = high.toFixed(cfg.decimals);
  if (lowEl) lowEl.textContent = low.toFixed(cfg.decimals);
  if (trendEl) {
    trendEl.textContent = Math.abs(pct) < 0.03 ? "Consolidation" : isUp ? "Haussière" : "Baissière";
    trendEl.className = isUp ? "positive" : "";
    if (!isUp && Math.abs(pct) >= 0.03) trendEl.style.color = "var(--red)";
    else trendEl.style.color = "";
  }

  chartBox.innerHTML = buildSvgChart(bars, cfg);
  attachChartHover(chartBox, bars, cfg);
}

const ALL_REAL_PAIRS = [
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

/**
 * Return all real pairs sorted with live open markets first, or pick the active single pair.
 */
export function getSortedRealPairs() {
  return [...ALL_REAL_PAIRS].sort((a, b) => {
    const aLive = feedStatus.marketOpenBySymbol && feedStatus.marketOpenBySymbol[a] ? 1 : 0;
    const bLive = feedStatus.marketOpenBySymbol && feedStatus.marketOpenBySymbol[b] ? 1 : 0;
    return bLive - aLive;
  });
}

export function resolveActivePair(preferredPair = "") {
  const sorted = getSortedRealPairs();
  if (preferredPair && ALL_REAL_PAIRS.includes(preferredPair)) {
    return preferredPair;
  }
  return sorted[0];
}

/**
 * Render the dedicated Pocket Option or Forex real-market analysis panel, prediction banner & telemetry.
 */
export function renderFocusedMarketView({
  panelEl,
  gridEl,
  switchBarEl,
  marketSelectEl,
  pairSelectEl,
  titleEl,
  pairsEl,
  chartEl,
  predictionEl,
  priceEl,
  deltaEl,
  tagEl,
  telemetryEl,
  marketFilter,
  activePair,
  tfCode,
  signalsData,
  attrName
}) {
  if (switchBarEl) {
    switchBarEl.querySelectorAll(`[${attrName}]`).forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute(attrName) === marketFilter);
    });
  }
  if (marketSelectEl && marketSelectEl.value !== marketFilter) {
    marketSelectEl.value = marketFilter;
  }

  const isFocused = marketFilter === "pocket_option" || marketFilter === "forex";
  if (gridEl) {
    gridEl.classList.toggle("single-market", isFocused);
  }
  if (!panelEl) return activePair;

  panelEl.classList.toggle("hidden", !isFocused);
  if (!isFocused) return activePair;

  const marketPairs = getSortedRealPairs();
  const chosenPair = resolveActivePair(activePair);
  if (pairSelectEl && pairSelectEl.value !== chosenPair) {
    pairSelectEl.value = chosenPair;
  }

  if (titleEl) {
    titleEl.textContent =
      marketFilter === "pocket_option"
        ? `Pocket Option — Bougies Réelles (${tfCode})`
        : `Forex — Bougies Réelles (${tfCode})`;
  }

  if (pairsEl) {
    pairsEl.innerHTML = marketPairs
      .map((sym) => {
        const isLive = feedStatus.marketOpenBySymbol && feedStatus.marketOpenBySymbol[sym];
        const dot = feedStatus.dataReliable ? (isLive ? "🟢 " : "⏸ ") : "";
        return `<button class="pill chip-btn ${sym === chosenPair ? "active" : ""}" type="button" data-focused-pair="${sym}">${dot}${sym}</button>`;
      })
      .join("");
  }

  renderRealChartInto(chartEl, chosenPair, tfCode, {
    priceEl,
    deltaEl,
    tagEl
  });

  const items =
    marketFilter === "pocket_option"
      ? signalsData?.pocketOption || []
      : signalsData?.forex || [];
  const match = items.find((s) => (s.pair || s.symbol) === chosenPair);

  if (predictionEl) {
    const now = getServerNowMs();
    const cycleStart = Math.floor(now / 60_000) * 60_000;
    const elapsed = Math.max(0, Math.min(59, Math.floor((now - cycleStart) / 1000)));
    const entryLeft = Math.max(0, 30 - elapsed);
    const nextLeft = Math.max(1, 60 - elapsed);
    const pad = (n) => String(n).padStart(2, "0");
    const emittedTime =
      match?.emittedTime ||
      signalsData?.emittedTime ||
      new Date(cycleStart).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const entryPill =
      entryLeft > 0
        ? `<span class="pill mono pred-entry-pill open" data-entry-countdown>⏱ Démarrez : 00:${pad(entryLeft)}</span>`
        : `<span class="pill mono pred-entry-pill closed" data-entry-countdown>⏸ Fenêtre 30s terminée · 00:${pad(nextLeft)}</span>`;
    const nextPill = `<span class="pill mono" data-next-pred-countdown>🔄 Nouvelle (1m) : 00:${pad(nextLeft)}</span>`;
    const timersHtml = `
      <div class="focused-pred-timers">
        <span class="pill mono">🕒 ${emittedTime}</span>
        ${entryPill}
        ${nextPill}
      </div>
    `;

    if (!match) {
      predictionEl.className = "focused-pred neutral";
      predictionEl.innerHTML = `<strong>En attente de synchronisation OHLC…</strong>${timersHtml}`;
    } else if (match.isTrade) {
      const sideCls = match.isBullish ? "bull" : "bear";
      const targetText =
        marketFilter === "forex"
          ? `Entrée ${match.entry} · TP ${match.tp} · SL ${match.sl}`
          : `Entrée ${match.entry} · Exp. ${match.timeframe}`;
      predictionEl.className = `focused-pred ${sideCls}`;
      predictionEl.innerHTML = `
        <div class="focused-pred-head">
          <span class="tag ${match.isBullish ? "" : "sell"}">${match.action} · ${match.pair || chosenPair}</span>
          <strong>Confiance ${match.confidence}%</strong>
        </div>
        ${timersHtml}
        <div class="focused-pred-meta mono">${targetText}</div>
        <div class="focused-pred-reason">${match.reason}</div>
      `;
    } else {
      predictionEl.className = "focused-pred neutral";
      predictionEl.innerHTML = `
        <div class="focused-pred-head">
          <span class="tag notrade">NO TRADE · ${chosenPair}</span>
          <strong>Filtré par sécurité</strong>
        </div>
        ${timersHtml}
        <div class="focused-pred-reason">${match.reason}</div>
      `;
    }
  }

  if (telemetryEl) {
    const t = match?.telemetry;
    const dec = t?.decimals ?? ASSETS[chosenPair]?.decimals ?? 4;
    if (!t) {
      telemetryEl.innerHTML = `<div class="telemetry-cell"><span>Statut</span><strong>${match ? match.action : "En attente"}</strong></div>`;
    } else {
      const actionCls =
        match.action === "NO TRADE"
          ? "gold"
          : match.action === "SELL" || match.action === "PUT"
            ? ""
            : "positive";
      telemetryEl.innerHTML = `
        <div class="telemetry-cell"><span>EMA 9 / EMA 21</span><strong class="mono">${t.ema9.toFixed(dec)} / ${t.ema21.toFixed(dec)}</strong></div>
        <div class="telemetry-cell"><span>RSI (14)</span><strong class="mono">${t.rsi.toFixed(1)}</strong></div>
        <div class="telemetry-cell"><span>MACD Hist.</span><strong class="mono">${t.macdHist >= 0 ? "+" : ""}${t.macdHist.toFixed(Math.min(6, dec + 2))}</strong></div>
        <div class="telemetry-cell"><span>ATR (14)</span><strong class="mono">${t.atr.toFixed(dec)} (×${t.atrRatio.toFixed(2)})</strong></div>
        <div class="telemetry-cell"><span>Support / Résist.</span><strong class="mono">${t.support ? t.support.toFixed(dec) : "—"} / ${t.resistance ? t.resistance.toFixed(dec) : "—"}</strong></div>
        <div class="telemetry-cell"><span>Multi-Timeframe</span><strong>${t.htfBias}</strong></div>
        <div class="telemetry-cell"><span>Décision IA</span><strong class="${actionCls}" style="${match.action === "SELL" || match.action === "PUT" ? "color:var(--red)" : ""}">${match.action}</strong></div>
      `;
    }
  }

  return chosenPair;
}

export function renderMarketWatch() {
  if (typeof document === "undefined") return;
  const tfKey = activeTimeframe === "1m" ? "M1" : activeTimeframe === "5m" ? "M5" : activeTimeframe === "15m" ? "M15" : activeTimeframe;
  renderRealChartInto(document.getElementById("clientMarketChart"), activeSymbol, tfKey, {
    priceEl: document.getElementById("marketLivePrice"),
    deltaEl: document.getElementById("marketLiveDelta"),
    tagEl: document.getElementById("marketAssetTag"),
    highEl: document.getElementById("marketHighVal"),
    lowEl: document.getElementById("marketLowVal"),
    trendEl: document.getElementById("marketTrendVal")
  });
}

export function initMarketWatch(onTimeframeOrPairChange = null) {
  if (typeof document === "undefined") return;
  const tabsWrap = document.getElementById("marketTabs");
  const tfWrap = document.getElementById("marketTimeframes");

  if (tabsWrap) {
    tabsWrap.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-market-pair]");
      if (!btn) return;
      activeSymbol = btn.dataset.marketPair;
      tabsWrap.querySelectorAll("[data-market-pair]").forEach((b) => {
        b.classList.toggle("active", b.dataset.marketPair === activeSymbol);
      });
      renderMarketWatch();
    });
  }

  if (tfWrap) {
    tfWrap.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-market-tf]");
      if (!btn) return;
      activeTimeframe = btn.dataset.marketTf;
      tfWrap.querySelectorAll("[data-market-tf]").forEach((b) => {
        b.classList.toggle("active", b.dataset.marketTf === activeTimeframe);
      });
      if (typeof onTimeframeOrPairChange === "function") {
        onTimeframeOrPairChange(activeTimeframe);
      }
      renderMarketWatch();
    });
  }

  renderMarketWatch();
}
