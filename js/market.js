const ASSETS = {
  "EUR/USD": { symbol: "EUR/USD", decimals: 4, base: 1.0845, step: 0.0004, tag: "Pocket Option · Forex" },
  "GBP/USD": { symbol: "GBP/USD", decimals: 4, base: 1.2682, step: 0.0005, tag: "Pocket Option · Forex" },
  "USD/JPY": { symbol: "USD/JPY", decimals: 2, base: 153.42, step: 0.06, tag: "Pocket Option · Forex" },
  "GBP/JPY": { symbol: "GBP/JPY", decimals: 2, base: 194.55, step: 0.09, tag: "Forex" },
  "XAU/USD": { symbol: "XAU/USD", decimals: 2, base: 2642.5, step: 1.4, tag: "Forex · Or" }
};

const TIMEFRAME_MULT = {
  "1m": 1,
  "5m": 1.8,
  "15m": 2.8
};

let activeSymbol = "EUR/USD";
let activeTimeframe = "1m";
let tickTimerId = null;
const seriesByPair = {};

function buildInitialSeries(symbol) {
  const cfg = ASSETS[symbol];
  const points = [];
  let price = cfg.base;
  const now = Date.now();

  for (let i = 29; i >= 0; i--) {
    const wave = Math.sin(i * 0.45) * cfg.step * 1.4 + (Math.random() - 0.48) * cfg.step * 1.6;
    price = Math.max(cfg.step * 10, price + wave);
    points.push({
      t: now - i * 60000,
      v: Number(price.toFixed(cfg.decimals))
    });
  }
  return points;
}

function getSeries(symbol) {
  if (!seriesByPair[symbol]) {
    seriesByPair[symbol] = buildInitialSeries(symbol);
  }
  return seriesByPair[symbol];
}

function stepSeries(symbol) {
  const cfg = ASSETS[symbol];
  const mult = TIMEFRAME_MULT[activeTimeframe] || 1;
  const pts = getSeries(symbol);
  const last = pts[pts.length - 1].v;
  const delta = (Math.random() - 0.485) * cfg.step * mult;
  const next = Number(Math.max(cfg.step * 10, last + delta).toFixed(cfg.decimals));

  pts.push({ t: Date.now(), v: next });
  if (pts.length > 36) pts.shift();
}

async function anchorSpotRates() {
  if (!navigator.onLine) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY", {
      signal: controller.signal
    });
    if (!res.ok) return;
    const data = await res.json();
    const r = data?.rates;
    if (!r) return;

    if (r.EUR) ASSETS["EUR/USD"].base = Number((1 / r.EUR).toFixed(4));
    if (r.GBP) ASSETS["GBP/USD"].base = Number((1 / r.GBP).toFixed(4));
    if (r.JPY) ASSETS["USD/JPY"].base = Number(r.JPY.toFixed(2));
    if (r.GBP && r.JPY) ASSETS["GBP/JPY"].base = Number((r.JPY / r.GBP).toFixed(2));

    // Re-seed pairs cleanly around anchored spot
    ["EUR/USD", "GBP/USD", "USD/JPY", "GBP/JPY"].forEach((sym) => {
      seriesByPair[sym] = buildInitialSeries(sym);
    });
    renderMarketWatch();
  } catch {
    // Keep baseline rates silently if external spot API is unreachable
  } finally {
    clearTimeout(timeout);
  }
}

function buildSvgChart(pts, cfg, isUp) {
  const w = 620;
  const h = 190;
  const padX = 10;
  const padY = 18;

  const values = pts.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || cfg.step;

  const coords = pts.map((p, idx) => {
    const x = padX + (idx / Math.max(1, pts.length - 1)) * (w - padX * 2);
    const y = h - padY - ((p.v - min) / span) * (h - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), v: p.v, t: p.t };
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

function attachChartHover(chartBox, pts, cfg) {
  const svg = chartBox.querySelector(".market-svg");
  const tooltip = chartBox.querySelector("#marketTooltip");
  const crosshair = chartBox.querySelector("#marketCrosshair");
  if (!svg || !tooltip || !crosshair) return;

  const updatePoint = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (pts.length - 1));
    const pt = pts[idx];
    if (!pt) return;

    const svgX = 10 + (idx / Math.max(1, pts.length - 1)) * 600;
    crosshair.setAttribute("x1", String(svgX));
    crosshair.setAttribute("x2", String(svgX));

    const timeStr = new Date(pt.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    tooltip.textContent = `${cfg.symbol} · ${pt.v.toFixed(cfg.decimals)} (${timeStr})`;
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
  const chartBox = document.getElementById("clientMarketChart");
  const priceEl = document.getElementById("marketLivePrice");
  const deltaEl = document.getElementById("marketLiveDelta");
  const tagEl = document.getElementById("marketAssetTag");
  const highEl = document.getElementById("marketHighVal");
  const lowEl = document.getElementById("marketLowVal");
  const trendEl = document.getElementById("marketTrendVal");

  if (!chartBox) return;

  const cfg = ASSETS[activeSymbol];
  if (tagEl) tagEl.textContent = cfg.tag;

  if (!navigator.onLine) {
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
    chartBox.innerHTML = `<div class="market-offline">HORS LIGNE<br>Connexion internet requise pour afficher les cotations et le graphique en direct.</div>`;
    return;
  }

  const pts = getSeries(activeSymbol);
  const first = pts[0].v;
  const last = pts[pts.length - 1].v;
  const values = pts.map((p) => p.v);
  const high = Math.max(...values);
  const low = Math.min(...values);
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

  chartBox.innerHTML = buildSvgChart(pts, cfg, isUp);
  attachChartHover(chartBox, pts, cfg);
}

export function stepAllSeries() {
  Object.keys(ASSETS).forEach((sym) => {
    stepSeries(sym);
  });
}

export function getMarketSnapshot() {
  const snapshot = {};
  Object.keys(ASSETS).forEach((sym) => {
    const cfg = ASSETS[sym];
    const pts = getSeries(sym);
    snapshot[sym] = {
      symbol: cfg.symbol,
      decimals: cfg.decimals,
      step: cfg.step,
      values: pts.map((p) => p.v),
      lastPrice: pts[pts.length - 1].v
    };
  });
  return snapshot;
}

export function initMarketWatch() {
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
      stepSeries(activeSymbol);
      renderMarketWatch();
    });
  }

  if (tickTimerId) clearInterval(tickTimerId);
  tickTimerId = window.setInterval(() => {
    if (!navigator.onLine) return;
    stepSeries(activeSymbol);
    renderMarketWatch();
  }, 3000);

  // Periodically refresh real spot FX rates every 60s when online
  window.setInterval(() => {
    if (navigator.onLine) {
      anchorSpotRates();
    }
  }, 60000);

  renderMarketWatch();
  anchorSpotRates();
}
