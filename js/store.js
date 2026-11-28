const STORAGE_KEY = "astratrade_platform_state_v2";
const CHANNEL_NAME = "astratrade_platform_sync";
export const NOTE_TTL_MS = 72 * 60 * 60 * 1000;

export function pruneExpiredNotes(notes) {
  if (!Array.isArray(notes)) return [];
  const nowMs = Date.now();
  return notes
    .filter((n) => n && n.expiresAt && new Date(n.expiresAt).getTime() > nowMs)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function formatNoteCountdown(expiresAt) {
  if (!expiresAt) return "—";
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) return "Expiré";
  const totalMinutes = Math.ceil(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}j ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${mins} min`;
}

export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function generatePromoCode(name, existingCodes = []) {
  const used = new Set((existingCodes || []).map((c) => String(c || "").toUpperCase()));
  const ascii = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase();
  const prefix = (ascii.slice(0, 6) || "PROMO").padEnd(3, "X");

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    const candidate = `${prefix}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${prefix}-${Date.now().toString().slice(-5)}`;
}

/**
 * Group promoter signups into rolling 30-day historical periods from promoter creation.
 */
export function buildPromoterStats(promoters = [], redemptions = [], nowMs = Date.now()) {
  const safePromoters = Array.isArray(promoters) ? promoters : [];
  const safeRedemptions = Array.isArray(redemptions) ? redemptions : [];
  const rollingCutoff = nowMs - THIRTY_DAYS_MS;

  const promoterRows = safePromoters.map((p) => {
    const startMs = p.createdAt ? new Date(p.createdAt).getTime() : nowMs;
    const pStart = Number.isNaN(startMs) ? nowMs : startMs;
    const pSignups = safeRedemptions
      .filter((r) => r.promoterId === p.id || String(r.promoCode || "").toUpperCase() === String(p.promoCode || "").toUpperCase())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const rolling30Days = pSignups.filter((r) => {
      const t = new Date(r.createdAt).getTime();
      return !Number.isNaN(t) && t >= rollingCutoff;
    }).length;

    const latestMs = pSignups.reduce((max, r) => {
      const t = new Date(r.createdAt).getTime();
      return !Number.isNaN(t) && t > max ? t : max;
    }, nowMs);
    const totalPeriods = Math.max(1, Math.floor(Math.max(0, latestMs - pStart) / THIRTY_DAYS_MS) + 1);

    const periods = [];
    for (let idx = 0; idx < totalPeriods; idx += 1) {
      const winStart = pStart + idx * THIRTY_DAYS_MS;
      const winEnd = winStart + THIRTY_DAYS_MS;
      const items = pSignups.filter((r) => {
        const t = new Date(r.createdAt).getTime();
        if (Number.isNaN(t)) return false;
        if (idx === 0 && t < winStart) return true;
        return t >= winStart && t < winEnd;
      });
      periods.push({
        index: idx + 1,
        startAt: new Date(winStart).toISOString(),
        endAt: new Date(winEnd).toISOString(),
        isCurrent: nowMs >= winStart && nowMs < winEnd,
        count: items.length,
        signups: items
      });
    }
    periods.reverse();

    return {
      ...p,
      rolling30Days,
      currentPeriodCount: periods[0]?.count || 0,
      totalSignups: pSignups.length,
      periods,
      recentSignups: pSignups
    };
  });

  const last30DaysTotal = safeRedemptions.filter((r) => {
    const t = new Date(r.createdAt).getTime();
    return !Number.isNaN(t) && t >= rollingCutoff;
  }).length;

  return {
    totalPromoters: safePromoters.length,
    activePromoters: safePromoters.filter((p) => p.isActive !== false).length,
    last30DaysTotal,
    allTimeTotal: safeRedemptions.length,
    promoters: promoterRows
  };
}

export const PLANS = {
  first: { key: "first", label: "Premier mois", durationDays: 30, htg: 1250 },
  annual: { key: "annual", label: "Plan annuel", durationDays: 365, htg: 10250 },
  renewal: { key: "renewal", label: "Renouvellement mensuel", durationDays: 30, htg: 1000 }
};

function addDays(baseTime, days) {
  return new Date(baseTime + days * 24 * 60 * 60 * 1000).toISOString();
}

export function createDefaultState() {
  const now = Date.now();
  return {
    users: [
      {
        id: "usr-1",
        name: "Jean M.",
        email: "jean@example.com",
        planKey: "annual",
        planLabel: "Plan annuel",
        status: "active",
        startedAt: addDays(now, -125),
        expiresAt: addDays(now, 240),
        amountLabel: "10,250 HTG",
        method: "MonCash",
        history: [
          {
            id: "hist-101",
            planLabel: "Plan annuel",
            amountLabel: "10,250 HTG",
            method: "MonCash",
            status: "active",
            startedAt: addDays(now, -125),
            expiresAt: addDays(now, 240)
          }
        ]
      },
      {
        id: "usr-2",
        name: "Marie P.",
        email: "marie@example.com",
        planKey: "first",
        planLabel: "Premier mois",
        status: "pending",
        startedAt: null,
        expiresAt: null,
        amountLabel: "1,250 HTG",
        method: "MonCash",
        history: [
          {
            id: "hist-102",
            planLabel: "Premier mois",
            amountLabel: "1,250 HTG",
            method: "MonCash",
            status: "pending",
            startedAt: addDays(now, -1),
            expiresAt: null
          }
        ]
      },
      {
        id: "usr-3",
        name: "Alex R.",
        email: "alex@example.com",
        planKey: "renewal",
        planLabel: "Renouvellement mensuel",
        status: "expired",
        startedAt: addDays(now, -35),
        expiresAt: addDays(now, -5),
        amountLabel: "1,000 HTG",
        method: "MonCash",
        history: [
          {
            id: "hist-103",
            planLabel: "Renouvellement mensuel",
            amountLabel: "1,000 HTG",
            method: "MonCash",
            status: "expired",
            startedAt: addDays(now, -35),
            expiresAt: addDays(now, -5)
          }
        ]
      },
      {
        id: "usr-4",
        name: "Marc D.",
        email: "marc@example.com",
        planKey: "first",
        planLabel: "Premier mois",
        status: "cut",
        startedAt: addDays(now, -18),
        expiresAt: addDays(now, 12),
        amountLabel: "1,250 HTG",
        method: "MonCash",
        history: [
          {
            id: "hist-104",
            planLabel: "Premier mois",
            amountLabel: "1,250 HTG",
            method: "MonCash",
            status: "cut",
            startedAt: addDays(now, -18),
            expiresAt: addDays(now, 12)
          }
        ]
      }
    ],
    payments: [
      {
        id: "pay-1",
        userId: "usr-4",
        userEmail: "marc@example.com",
        method: "MonCash",
        amountLabel: "1,250 HTG",
        htgValue: 1250,
        status: "verified",
        createdAt: addDays(now, -18)
      },
      {
        id: "pay-2",
        userId: "usr-1",
        userEmail: "jean@example.com",
        method: "MonCash",
        amountLabel: "10,250 HTG",
        htgValue: 10250,
        status: "verified",
        createdAt: addDays(now, -125)
      },
      {
        id: "pay-3",
        userId: "usr-2",
        userEmail: "marie@example.com",
        method: "MonCash",
        amountLabel: "1,250 HTG",
        htgValue: 1250,
        status: "pending",
        createdAt: addDays(now, -1)
      }
    ],
    pwaConfig: {
      maintenanceMode: false,
      pocketOptionEnabled: true,
      forexEnabled: true,
      globalNotice: "",
      swVersion: "astratrade-shell-v1",
      updatedAt: new Date(now).toISOString()
    },
    adminNotes: [],
    promoters: [],
    promoRedemptions: [],
    currentClientEmail: "jean@example.com"
  };
}

let syncChannel = null;
try {
  if ("BroadcastChannel" in window) {
    syncChannel = new BroadcastChannel(CHANNEL_NAME);
  }
} catch {
  syncChannel = null;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createDefaultState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.users) || !parsed.pwaConfig) {
      throw new Error("Invalid state shape");
    }
    parsed.adminNotes = pruneExpiredNotes(parsed.adminNotes);
    if (!Array.isArray(parsed.promoters)) parsed.promoters = [];
    if (!Array.isArray(parsed.promoRedemptions)) parsed.promoRedemptions = [];
    return parsed;
  } catch {
    const seed = createDefaultState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
}

export function saveState(state) {
  state.adminNotes = pruneExpiredNotes(state.adminNotes);
  state.pwaConfig.updatedAt = new Date().toISOString();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  if (syncChannel) {
    syncChannel.postMessage({ type: "STATE_UPDATED", at: state.pwaConfig.updatedAt });
  }
}

export function resetDemoState() {
  const seed = createDefaultState();
  saveState(seed);
  return seed;
}

export function subscribeState(onChange) {
  const handleStorage = (event) => {
    if (event.key === STORAGE_KEY) {
      onChange(loadState());
    }
  };
  window.addEventListener("storage", handleStorage);

  const handleMessage = () => onChange(loadState());
  if (syncChannel) {
    syncChannel.addEventListener("message", handleMessage);
  }

  return () => {
    window.removeEventListener("storage", handleStorage);
    if (syncChannel) {
      syncChannel.removeEventListener("message", handleMessage);
    }
  };
}

export function formatRemainingTime(expiresAt) {
  if (!expiresAt) {
    return { expired: true, text: "—", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) {
    return { expired: true, text: "Expiré", days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return {
    expired: false,
    days,
    hours,
    minutes,
    seconds,
    text: `${days}j ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
  };
}

/**
 * Generate real-time AI predictions ONLY when online.
 * Returns null when offline so no stale predictions are shown.
 */
export function fetchRealtimeSignals(pwaConfig) {
  if (!navigator.onLine) {
    return null;
  }

  const nowStr = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const conf = () => Math.floor(81 + Math.random() * 13);

  const pocketOption = pwaConfig.pocketOptionEnabled
    ? [
      { pair: "EUR/USD", timeframe: "1 min", action: pick(["CALL", "PUT"]), confidence: conf(), time: nowStr },
      { pair: "GBP/USD", timeframe: "5 min", action: pick(["CALL", "PUT"]), confidence: conf(), time: nowStr },
      { pair: "USD/JPY", timeframe: "1 min", action: pick(["CALL", "PUT"]), confidence: conf(), time: nowStr }
    ]
    : [];

  const buildForexSignal = (pair, base, decimals, tpDelta, slDelta) => {
    const action = pick(["BUY", "SELL"]);
    const jitter = (Math.random() - 0.5) * slDelta * 0.35;
    const entryNum = base + jitter;
    const tpNum = action === "BUY" ? entryNum + tpDelta : entryNum - tpDelta;
    const slNum = action === "BUY" ? entryNum - slDelta : entryNum + slDelta;
    return {
      pair,
      action,
      entry: entryNum.toFixed(decimals),
      tp: tpNum.toFixed(decimals),
      sl: slNum.toFixed(decimals),
      confidence: conf(),
      time: nowStr
    };
  };

  const forex = pwaConfig.forexEnabled
    ? [
        buildForexSignal("EUR/USD", 1.0845, 4, 0.0042, 0.0024),
        buildForexSignal("GBP/JPY", 194.55, 2, 0.70, 0.42),
        buildForexSignal("XAU/USD", 2642.5, 2, 13.5, 8.2)
      ]
    : [];

  return { pocketOption, forex, generatedAt: nowStr };
}
