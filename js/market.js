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
  "GBP/JPY": { symbol: "GBP/JPY", decimals: 2, tag: "Forex · GBP/JPY" },
  "XAU/USD": { symbol: "XAU/USD", decimals: 2, tag: "Or · XAU/USD" }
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

  feedStatus = {
    dataReliable: Boolean(feedPayload.dataReliable),
    marketOpen: Boolean(feedPayload.marketOpen),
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

function buildSvgChart(bars, cfg, isUp) {
  const w = 620;
  const h = 190;
  const padX = 10;
  const padY = 18;

  const slice = bars.slice(-45);
  const values = slice.map((b) => b.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1e-5;

  const coords = slice.map((b, idx) => {
    const x = padX + (idx / Math.max(1, slice.length - 1)) * (w - padX * 2);
    const y = h - padY - ((b.close - min) / span) * (h - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), v: b.close, t: b.time };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x} ${c.y}`)
    .join(" ");

  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`;
  const stroke = isUp ? "#35c98b" : "#ff6878";
  const lastPt = coords[coords.length - 1];

  const gridLines = [0.2, 0.5, 0.8]
    .map((f) => {
      const y = (h * f).toFixed(1);
      return `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="#26364d" stroke-opacity="0.55" stroke-dasharray="4 4"/>`;
    })
    .join("");

  return `
    <svg class="market-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${cfg.symbol} chart">
      <defs>
        <linearGradient id="astraAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#astraAreaGrad)"/>
      <path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${lastPt.x}" cy="${lastPt.y}" r="4.5" fill="${stroke}" stroke="#080d18" stroke-width="2"/>
      <line id="marketCrosshair" x1="-10" y1="0" x2="-10" y2="${h}" stroke="#d9b568" stroke-opacity="0.6" stroke-dasharray="3 3"/>
    </svg>
    <div class="market-tooltip hidden" id="marketTooltip"></div>
  `;
}

function attachChartHover(chartBox, bars, cfg) {
  const svg = chartBox.querySelector(".market-svg");
  const tooltip = chartBox.querySelector("#marketTooltip");
  const crosshair = chartBox.querySelector("#marketCrosshair");
  if (!svg || !tooltip || !crosshair) return;

  const slice = bars.slice(-45);
  const updatePoint = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (slice.length - 1));
    const pt = slice[idx];
    if (!pt) return;

    const svgX = 10 + (idx / Math.max(1, slice.length - 1)) * 600;
    crosshair.setAttribute("x1", String(svgX));
    crosshair.setAttribute("x2", String(svgX));

    const timeStr = new Date(pt.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    tooltip.textContent = `${cfg.symbol} · ${pt.close.toFixed(cfg.decimals)} (${timeStr})`;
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

export function renderMarketWatch() {
  if (typeof document === "undefined") return;
  const chartBox = document.getElementById("clientMarketChart");
  const priceEl = document.getElementById("marketLivePrice");
  const deltaEl = document.getElementById("marketLiveDelta");
  const tagEl = document.getElementById("marketAssetTag");
  const highEl = document.getElementById("marketHighVal");
  const lowEl = document.getElementById("marketLowVal");
  const trendEl = document.getElementById("marketTrendVal");

  if (!chartBox) return;

  const cfg = ASSETS[activeSymbol];
  if (tagEl) {
    tagEl.textContent = feedStatus.dataReliable
      ? feedStatus.marketOpen
        ? `${cfg.tag} · OHLC en direct (${feedStatus.source})`
        : `${cfg.tag} · Clôture réelle (${feedStatus.source})`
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

  const tfKey = activeTimeframe === "1m" ? "M1" : activeTimeframe === "5m" ? "M5" : activeTimeframe === "15m" ? "M15" : activeTimeframe;
  const bars = getOhlcSeries(activeSymbol, tfKey);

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

  const slice = bars.slice(-45);
  const first = slice[0].close;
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

  chartBox.innerHTML = buildSvgChart(slice, cfg, isUp);
  attachChartHover(chartBox, slice, cfg);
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
