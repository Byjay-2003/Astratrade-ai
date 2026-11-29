import { setLang, initSavedLang } from "./i18n.js";
import { initPWA, updateNetworkStatus } from "./pwa.js";
import { isSupabaseConfigured } from "./config.js";
import {
  PLANS,
  loadState,
  saveState,
  resetDemoState,
  subscribeState,
  formatRemainingTime,
  NOTE_TTL_MS,
  pruneExpiredNotes,
  formatNoteCountdown,
  generatePromoCode,
  buildPromoterStats,
  calculatePromoterPayouts
} from "./store.js";
import { initMarketWatch, renderMarketWatch, renderRealChartInto, setRealMarketFeed, getMarketFeedStatus, renderFocusedMarketView, resolveActivePair } from "./market.js";
import { generateAutonomousSignals, getCandleWindowInfo, getPredictionTimingInfo, getLastVerification } from "./ai-engine.js";
import { getPerformanceReport, mergeRemoteSignalLogs } from "./performance-engine.js";
import {
  getAuthContext,
  signOutUser,
  fetchAdminBundle,
  adminUserActionDb,
  adminPaymentActionDb,
  adminUpdatePwaConfigDb,
  adminResetRevenueDb,
  adminPublishSignalDb,
  fetchRealtimeMarketBundle,
  upsertSignalLogDb,
  fetchSignalLogsDb,
  fetchAdminNotesDb,
  adminCreateNoteDb,
  adminDeleteNoteDb,
  fetchPromotersBundleDb,
  adminCreatePromoterDb,
  adminTogglePromoterDb,
  adminDeletePromoterDb,
  adminDeletePaymentDb,
  adminClearPaymentsHistoryDb,
  adminDeletePromoRedemptionDb,
  adminClearPromoRedemptionsDb,
  adminDeleteUserAccountDb,
  subscribeAdminRealtime
} from "./supabase-client.js";

const ADMIN_SESSION_KEY = "astratrade_admin_unlocked_v1";
const DEMO_ADMIN_EMAIL = "admin@astratrade.ai";
const DEMO_ADMIN_CODE = "ASTRATRADE-ADMIN";

const usingSupabase = isSupabaseConfigured();
let state = loadState();
let supabaseAdminData = null;
let adminNotes = [];
let adminNotesMissingTable = false;
let promotersBundle = { missingTable: false, promoters: [], redemptions: [] };
let selectedPromoHistoryId = "all";
let selectedPayoutMonth = "current";
let selectedPayoutPromoterId = "all";
let currentAdminUserId = null;
let userFilter = "all";
let searchQuery = "";
let selectedAdminTf = "M1";
let selectedAdminMarket = "pocket_option";
let selectedAdminPair = "";
let focusedAdminPair = "";
let adminSelectivityMode = "permissive20";
let lastAdminCandleMs = null;
let lastAdminMinuteBucket = null;
let isAdminSignalsRefreshing = false;
let signalIntervalId = null;
let unsubscribeAdminRealtime = null;

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showAdminNotice(msg) {
  const el = document.getElementById("adminActionNotice");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function isAdminUnlockedLocal() {
  return sessionStorage.getItem(ADMIN_SESSION_KEY) === "1";
}

function setAdminUnlockedLocal(unlocked) {
  if (unlocked) {
    sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
  } else {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }
  syncAuthGateLocal();
}

function syncAuthGateLocal() {
  const gate = document.getElementById("adminAuthGate");
  const shell = document.getElementById("adminShell");
  const unlocked = isAdminUnlockedLocal();
  if (gate) gate.classList.toggle("hidden", unlocked);
  if (shell) shell.classList.toggle("hidden", !unlocked);
  if (unlocked) {
    renderAll();
    startRealtimeSignalLoop();
  } else {
    stopRealtimeSignalLoop();
  }
}

export function showAdminPage(page) {
  document.querySelectorAll('[id^="admin-page-"]').forEach((section) => {
    section.classList.add("hidden");
  });
  const target = document.getElementById("admin-page-" + page);
  if (target) {
    target.classList.remove("hidden");
  }
  document.querySelectorAll("#adminNav button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });
}

function getActiveAdminData() {
  return usingSupabase && supabaseAdminData ? supabaseAdminData : state;
}

function statusBadge(status) {
  const labels = {
    active: "Active",
    pending: "Pending",
    expired: "Expired",
    cut: "Cut",
    verified: "Verified",
    rejected: "Rejected",
    inactive: "Inactive"
  };
  const cls = status === "verified" ? "active" : status === "rejected" ? "expired" : status;
  return `<span class="status ${cls}">${labels[status] || status}</span>`;
}

function renderOverview() {
  const data = getActiveAdminData();
  const users = data.users || [];
  const payments = data.payments || [];
  const activeCount = users.filter((u) => u.status === "active").length;
  const cutOrExpired = users.filter((u) => u.status === "cut" || u.status === "expired").length;
  const pendingCount = users.filter((u) => u.status === "pending").length;
  const resetAt = data.pwaConfig?.revenueResetAt || null;
  const resetMs = resetAt ? new Date(resetAt).getTime() : 0;
  const totalRevenue = payments
    .filter((p) => {
      if (p.status !== "verified") return false;
      if (!resetMs || Number.isNaN(resetMs)) return true;
      const payMs = new Date(p.verifiedAt || p.createdAt || 0).getTime();
      return !Number.isNaN(payMs) && payMs > resetMs;
    })
    .reduce((sum, p) => {
      const val =
        typeof p.htgValue === "number"
          ? p.htgValue
          : Number(String(p.amountLabel || "").replace(/[^\d]/g, "") || 0);
      return sum + val;
    }, 0);

  document.getElementById("kpiTotalUsers").textContent = String(users.length);
  document.getElementById("kpiActivePlans").textContent = String(activeCount);
  document.getElementById("kpiCutPending").textContent = `${cutOrExpired} / ${pendingCount}`;
  document.getElementById("kpiRevenue").textContent = `${totalRevenue.toLocaleString("en-US")} HTG`;
  const revSubEl = document.getElementById("kpiRevenueSub");
  if (revSubEl) {
    revSubEl.textContent =
      resetMs && !Number.isNaN(resetMs)
        ? `Depuis le ${new Date(resetMs).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
        : "Cumul global vérifié";
  }

  const paymentsWrap = document.getElementById("adminRecentPayments");
  if (!paymentsWrap) return;

  if (payments.length === 0) {
    paymentsWrap.innerHTML = `<div class="metric">Aucun paiement enregistré pour le moment.</div>`;
    return;
  }

  paymentsWrap.innerHTML = payments
    .map((pay) => {
      const actions =
        pay.status === "pending"
          ? `<div class="inline-actions">
               <button class="btn btn-sm" data-pay-action="verify" data-pay-id="${pay.id}">Valider</button>
               <button class="btn secondary btn-sm" data-pay-action="reject" data-pay-id="${pay.id}">Refuser</button>
               <button class="btn danger btn-sm" data-pay-action="delete" data-pay-id="${pay.id}">Supprimer</button>
             </div>`
          : `<div class="inline-actions">
               ${statusBadge(pay.status)}
               <button class="btn danger btn-sm" data-pay-action="delete" data-pay-id="${pay.id}">Supprimer</button>
             </div>`;
      return `
        <div class="signal">
          <div>
            <strong>${pay.method} · ${pay.amountLabel}</strong>
            <div class="metric">${pay.userEmail}</div>
          </div>
          ${actions}
        </div>
      `;
    })
    .join("");
}

function renderUsersTable() {
  const tbody = document.getElementById("adminUsersBody");
  if (!tbody) return;

  const users = getActiveAdminData().users || [];
  const q = searchQuery.trim().toLowerCase();
  const filtered = users.filter((u) => {
    const matchStatus = userFilter === "all" || u.status === userFilter;
    const matchQuery =
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.planLabel.toLowerCase().includes(q);
    return matchStatus && matchQuery;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="metric">Aucun utilisateur trouvé pour ce filtre.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((user) => {
      const rem = user.status === "active" ? formatRemainingTime(user.expiresAt) : null;
      const effectiveStatus = rem && rem.expired ? "expired" : user.status;
      const remaining =
        effectiveStatus === "active" && rem
          ? rem.text
          : effectiveStatus === "cut"
          ? "Coupé par admin"
          : effectiveStatus === "expired"
          ? "Expiré"
          : "—";

      return `
        <tr>
          <td><strong>${user.name}</strong></td>
          <td>${user.email}</td>
          <td>${user.planLabel} <span class="metric">(${user.amountLabel})</span></td>
          <td>${statusBadge(effectiveStatus)}</td>
          <td class="mono">${remaining}</td>
          <td>
            <div class="inline-actions">
              <button class="btn btn-sm" data-user-action="activate30" data-user-id="${user.id}">+30j</button>
              <button class="btn secondary btn-sm" data-user-action="activate365" data-user-id="${user.id}">+1 an</button>
              ${
                user.status === "cut"
                  ? `<button class="btn secondary btn-sm" data-user-action="reactivate" data-user-id="${user.id}">Réactiver</button>`
                  : `<button class="btn danger btn-sm" data-user-action="cut" data-user-id="${user.id}">Couper</button>`
              }
              <button class="btn danger btn-sm" data-user-action="delete" data-user-id="${user.id}">Supprimer compte</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

let adminFeedFetchedAt = 0;
let adminFeedTf = "";

async function syncAdminMarketFeed(tfCode, forceFetch = false) {
  const now = Date.now();
  if (!forceFetch && adminFeedTf === tfCode && now - adminFeedFetchedAt < 18000 && getMarketFeedStatus().dataReliable) {
    return;
  }
  adminFeedTf = tfCode;
  adminFeedFetchedAt = now;

  if (!usingSupabase) {
    setRealMarketFeed({
      dataReliable: false,
      source: "none",
      timeframe: tfCode,
      reason: "Mode démo local : aucune source de bougies OHLC réelles connectée (signaux bloqués).",
      candles: {},
      htfCandles: {},
      otcAvailable: false
    });
    renderMarketWatch();
    return;
  }

  const feed = await fetchRealtimeMarketBundle(tfCode);
  setRealMarketFeed(feed);
  renderMarketWatch();
}

async function renderSignals(forceRefresh = false) {
  const offlineNotice = document.getElementById("adminSignalsOffline");
  const poCard = document.getElementById("adminPocketCard");
  const fxCard = document.getElementById("adminForexCard");
  const poWrap = document.getElementById("adminPocketSignals");
  const fxWrap = document.getElementById("adminForexSignals");
  const updatedEl = document.getElementById("adminSignalsUpdated");
  const timerEl = document.getElementById("adminNextSignalTimer");
  const verifEl = document.getElementById("adminLastVerifNotif");
  const syncBtn = document.getElementById("syncAiToDbBtn");
  const cfg = getActiveAdminData().pwaConfig;

  if (syncBtn) {
    syncBtn.classList.toggle("hidden", !usingSupabase);
  }

  const win = getCandleWindowInfo(selectedAdminTf);
  const timing = getPredictionTimingInfo();
  const isNewCandle = lastAdminCandleMs !== null && lastAdminCandleMs !== win.candleStartMs;
  const isNewMinute = lastAdminMinuteBucket !== null && lastAdminMinuteBucket !== timing.cycleStartMs;
  if (forceRefresh || isNewCandle || isNewMinute || adminFeedTf !== selectedAdminTf) {
    await syncAdminMarketFeed(selectedAdminTf, forceRefresh || isNewCandle || isNewMinute);
  }

  const resolvedPair = resolveActivePair(focusedAdminPair || selectedAdminPair);
  focusedAdminPair = resolvedPair;
  selectedAdminPair = resolvedPair;

  const data = generateAutonomousSignals(cfg, selectedAdminTf, forceRefresh || isNewMinute, {
    selectivityMode: adminSelectivityMode,
    marketFilter: selectedAdminMarket,
    pairFilter: resolvedPair,
    onSignalEmitted: usingSupabase ? (entry) => upsertSignalLogDb(entry) : null,
    onSignalSettled: usingSupabase ? (entry) => upsertSignalLogDb(entry) : null
  });

  if (!data) {
    if (offlineNotice) offlineNotice.classList.remove("hidden");
    const focusedPanel = document.getElementById("adminFocusedMarketPanel");
    if (focusedPanel) focusedPanel.classList.add("hidden");
    if (poWrap) poWrap.innerHTML = `<div class="metric">Connexion internet requise pour les prédictions IA en temps réel.</div>`;
    if (fxWrap) fxWrap.innerHTML = `<div class="metric">Connexion internet requise pour les prédictions IA en temps réel.</div>`;
    if (updatedEl) updatedEl.textContent = "Hors ligne";
    if (timerEl) timerEl.textContent = "Hors ligne";
    if (verifEl) verifEl.classList.add("hidden");
    return;
  }

  lastAdminCandleMs = data.candleStartMs;
  lastAdminMinuteBucket = data.minuteBucket || timing.cycleStartMs;
  if (offlineNotice) {
    if ((!data.dataReliable || !data.marketOpen) && data.feedReason) {
      offlineNotice.textContent = `⚠ ${data.feedReason}`;
      offlineNotice.classList.remove("hidden");
    } else {
      offlineNotice.classList.add("hidden");
    }
  }
  if (timerEl) timerEl.textContent = `Nouvelle (1m) : ${timing.nextPredictionText} · ${win.tf} : ${win.remainingText}`;
  if (updatedEl) updatedEl.textContent = `🕒 ${data.emittedTime || data.candleLabel} · ${data.engine}`;

  focusedAdminPair = renderFocusedMarketView({
    panelEl: document.getElementById("adminFocusedMarketPanel"),
    gridEl: document.getElementById("adminSignalsGrid"),
    switchBarEl: document.getElementById("adminMarketSwitchBar"),
    marketSelectEl: document.getElementById("adminMarketFilter"),
    pairSelectEl: document.getElementById("adminPairFilter"),
    titleEl: document.getElementById("adminFocusedTitle"),
    pairsEl: document.getElementById("adminFocusedPairs"),
    chartEl: document.getElementById("adminFocusedChart"),
    predictionEl: document.getElementById("adminFocusedPrediction"),
    priceEl: document.getElementById("adminFocusedPrice"),
    deltaEl: document.getElementById("adminFocusedDelta"),
    tagEl: document.getElementById("adminFocusedTag"),
    telemetryEl: document.getElementById("adminFocusedTelemetry"),
    marketFilter: selectedAdminMarket,
    activePair: focusedAdminPair,
    tfCode: win.tf,
    signalsData: data,
    attrName: "data-admin-market"
  });

  const showPo = selectedAdminMarket === "all" || selectedAdminMarket === "pocket_option";
  const showFx = selectedAdminMarket === "all" || selectedAdminMarket === "forex";
  if (poCard) poCard.classList.toggle("hidden", !showPo);
  if (fxCard) fxCard.classList.toggle("hidden", !showFx);

  const filterPair = (items) =>
    selectedAdminPair === "all"
      ? items
      : items.filter((s) => (s.pair || s.symbol) === selectedAdminPair);

  const tagClassFor = (action) =>
    action === "NO TRADE" ? "notrade" : action === "SELL" || action === "PUT" ? "sell" : "";

  const sortSignals = (items) =>
    [...items].sort((a, b) => {
      const rank = (s) => (s.isTrade ? 2 : s.rejectCode === "STALE_DATA" ? 0 : 1);
      return rank(b) - rank(a);
    });

  if (poWrap && showPo) {
    const poItems = sortSignals(filterPair(data.pocketOption));
    if (!cfg.pocketOptionEnabled) {
      poWrap.innerHTML = `<div class="notice">Flux Pocket Option désactivé depuis le Contrôle Général PWA.</div>`;
    } else if (!poItems.length) {
      poWrap.innerHTML = `<div class="metric">Aucune paire Pocket Option sélectionnée pour ce filtre.</div>`;
    } else {
      poWrap.innerHTML = poItems
        .map(
          (s) => `
          <div class="signal">
            <div>
              <strong>${s.pair} · ${s.timeframe} · <span class="mono">🕒 ${s.emittedTime || s.time}</span></strong>
              <div class="signal-meta">${s.isTrade ? `Entrée ${s.entry} · ` : ""}${s.reason}${s.isTrade ? ` · Score ${s.confidence}%` : ""} · <span class="mono" data-entry-countdown></span></div>
            </div>
            <span class="tag ${tagClassFor(s.action)}">${s.action}</span>
          </div>`
        )
        .join("");
    }
  }

  if (fxWrap && showFx) {
    const fxItems = sortSignals(filterPair(data.forex));
    if (!cfg.forexEnabled) {
      fxWrap.innerHTML = `<div class="notice">Flux Forex désactivé depuis le Contrôle Général PWA.</div>`;
    } else if (!fxItems.length) {
      fxWrap.innerHTML = `<div class="metric">Aucune paire Forex sélectionnée pour ce filtre.</div>`;
    } else {
      fxWrap.innerHTML = fxItems
        .map(
          (s) => `
          <div class="signal">
            <div>
              <strong>${s.pair} · ${s.timeframe} · <span class="mono">🕒 ${s.emittedTime || s.time}</span></strong>
              <div class="signal-meta">${s.isTrade ? `Entrée ${s.entry} · TP ${s.tp} · SL ${s.sl} · ` : ""}${s.reason}${s.isTrade ? ` · Score ${s.confidence}%` : ""} · <span class="mono" data-entry-countdown></span></div>
            </div>
            <span class="tag ${tagClassFor(s.action)}">${s.action}</span>
          </div>`
        )
        .join("");
    }
  }

  syncAdminPredictionCountdowns();

  if (verifEl) {
    const perf = getPerformanceReport();
    const o = perf.overall;
    const perfSuffix = o.decided > 0 ? ` | Réel : ${o.wins}W / ${o.losses}L (${o.winratePct}%)` : "";
    const last = getLastVerification(selectedAdminTf, selectedAdminMarket, selectedAdminPair);
    if (!last) {
      verifEl.className = "notice";
      verifEl.textContent = `⏳ En attente de clôture de la bougie ${selectedAdminTf} pour vérifier WIN / LOSS / INCONCLUSIVE${perfSuffix}.`;
    } else if (last.result === "WIN") {
      verifEl.className = "notice verif-ok";
      verifEl.textContent = `✔ WIN — ${last.market} · ${last.pair} · ${last.action} à ${last.time} : Entrée ${last.entry} → Clôture ${last.exit}${perfSuffix}`;
    } else if (last.result === "INCONCLUSIVE") {
      verifEl.className = "notice";
      verifEl.textContent = `⚪ INCONCLUSIVE — ${last.market} · ${last.pair} · ${last.action} à ${last.time}${perfSuffix}`;
    } else {
      verifEl.className = "notice verif-fail";
      verifEl.textContent = `✖ LOSS — ${last.market} · ${last.pair} · ${last.action} à ${last.time} : Entrée ${last.entry} → Clôture ${last.exit}${perfSuffix}`;
    }
  }
}

function renderPwaControl() {
  const cfg = getActiveAdminData().pwaConfig;
  const maintBtn = document.getElementById("toggleMaintenanceBtn");
  const poBtn = document.getElementById("togglePocketBtn");
  const fxBtn = document.getElementById("toggleForexBtn");
  const noticeInput = document.getElementById("globalNoticeInput");
  const swStatusEl = document.getElementById("adminSwStatus");
  const resetBtn = document.getElementById("resetDemoBtn");

  if (resetBtn) {
    resetBtn.classList.toggle("hidden", usingSupabase);
  }
  if (maintBtn) {
    maintBtn.textContent = cfg.maintenanceMode ? "Maintenance : ACTIVÉE" : "Plateforme : OUVERTE";
    maintBtn.className = cfg.maintenanceMode ? "btn danger btn-sm" : "btn btn-sm";
  }
  if (poBtn) {
    poBtn.textContent = cfg.pocketOptionEnabled ? "Pocket Option : ACTIF" : "Pocket Option : COUPÉ";
    poBtn.className = cfg.pocketOptionEnabled ? "btn btn-sm" : "btn secondary btn-sm";
  }
  if (fxBtn) {
    fxBtn.textContent = cfg.forexEnabled ? "Forex : ACTIF" : "Forex : COUPÉ";
    fxBtn.className = cfg.forexEnabled ? "btn btn-sm" : "btn secondary btn-sm";
  }
  if (noticeInput && document.activeElement !== noticeInput) {
    noticeInput.value = cfg.globalNotice || "";
  }
  if (swStatusEl) {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        swStatusEl.textContent = reg
          ? `Service Worker actif (${cfg.swVersion}) · Scope: ${reg.scope}`
          : `Service Worker non enregistré (${cfg.swVersion})`;
      });
    } else {
      swStatusEl.textContent = "Service Worker non supporté par ce navigateur";
    }
  }
}

function renderAdminNotesList() {
  const badge = document.getElementById("adminNotesCountBadge");
  const listEl = document.getElementById("adminNotesList");
  adminNotes = pruneExpiredNotes(adminNotes);

  if (badge) {
    badge.textContent = String(adminNotes.length);
    badge.classList.toggle("hidden", adminNotes.length === 0);
  }
  if (!listEl) return;

  if (adminNotesMissingTable) {
    listEl.innerHTML = `<div class="notice">Table <code>admin_notes</code> absente dans Supabase. Exécutez <code>supabase/migration_admin_notes.sql</code> dans Supabase → SQL Editor.</div>`;
    return;
  }

  if (adminNotes.length === 0) {
    listEl.innerHTML = `<div class="metric">Aucun message actif pour le moment.</div>`;
    return;
  }

  listEl.innerHTML = adminNotes
    .map((n) => {
      const sentStr = n.createdAt
        ? new Date(n.createdAt).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";
      const remStr = formatNoteCountdown(n.expiresAt);
      return `
        <div class="note-item">
          <div class="note-item-head">
            <div>
              <strong>${escapeHtml(n.title || "Note Administrateur")}</strong>
              <div class="signal-meta">${escapeHtml(sentStr)} · Suppression auto dans ${escapeHtml(remStr)}</div>
            </div>
            <button class="btn danger btn-sm" type="button" data-delete-note-id="${escapeHtml(n.id)}">Supprimer</button>
          </div>
          <p class="note-body">${escapeHtml(n.message)}</p>
        </div>
      `;
    })
    .join("");
}

async function loadAdminNotes() {
  try {
    if (usingSupabase) {
      const res = await fetchAdminNotesDb();
      adminNotesMissingTable = Boolean(res.missingTable);
      adminNotes = pruneExpiredNotes(res.notes);
    } else {
      adminNotesMissingTable = false;
      adminNotes = pruneExpiredNotes(state.adminNotes);
    }
  } catch (err) {
    showAdminNotice(`Erreur chargement notes : ${err.message}`);
  }
  renderAdminNotesList();
}

async function loadPromotersData() {
  try {
    if (usingSupabase) {
      promotersBundle = await fetchPromotersBundleDb();
    } else {
      promotersBundle = {
        missingTable: false,
        promoters: state.promoters || [],
        redemptions: state.promoRedemptions || []
      };
    }
  } catch (err) {
    showAdminNotice(`Erreur chargement promoteurs : ${err.message}`);
  }
  renderPromotersModal();
  renderPromoterPayoutsModal();
}

function formatMonthLabel(monthKey) {
  if (!monthKey || monthKey === "all") return "Tous les mois (Cumulé)";
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
}

function renderPromoterPayoutsModal() {
  const data = getActiveAdminData();
  const payouts = calculatePromoterPayouts(
    promotersBundle.promoters,
    promotersBundle.redemptions,
    data.payments || [],
    selectedPayoutMonth
  );

  const monthSelect = document.getElementById("payoutMonthSelect");
  if (monthSelect) {
    const opts = [
      ...payouts.availableMonths.map((mk) => {
        const prefix = mk === payouts.currentMonthKey ? "Mois en cours — " : "";
        return `<option value="${escapeHtml(mk)}">${escapeHtml(prefix + formatMonthLabel(mk))}</option>`;
      }),
      `<option value="all">Tous les mois (Total cumulé)</option>`
    ];
    monthSelect.innerHTML = opts.join("");
    monthSelect.value = payouts.selectedMonth;
  }

  const promFilter = document.getElementById("payoutPromoterFilter");
  if (promFilter) {
    const opts = [
      `<option value="all">Tous les promoteurs (${payouts.rows.length})</option>`,
      ...payouts.rows.map(
        (r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)} (${escapeHtml(r.promoCode)})</option>`
      )
    ];
    promFilter.innerHTML = opts.join("");
    const exists = payouts.rows.some((r) => r.id === selectedPayoutPromoterId);
    promFilter.value = exists ? selectedPayoutPromoterId : "all";
    selectedPayoutPromoterId = promFilter.value;
  }

  const kpiTotal = document.getElementById("kpiPayoutPeriodHtg");
  const kpiFirst = document.getElementById("kpiPayoutFirstCount");
  const kpiRenewal = document.getElementById("kpiPayoutRenewalCount");
  const kpiAllTime = document.getElementById("kpiPayoutAllTimeHtg");
  if (kpiTotal) kpiTotal.textContent = `${payouts.summary.periodTotalHtg.toLocaleString("en-US")} HTG`;
  if (kpiFirst) kpiFirst.textContent = `${payouts.summary.periodFirstCount} (${(payouts.summary.periodFirstCount * 250).toLocaleString("en-US")} HTG)`;
  if (kpiRenewal) kpiRenewal.textContent = `${payouts.summary.periodRenewalCount} (${(payouts.summary.periodRenewalCount * 150).toLocaleString("en-US")} HTG)`;
  if (kpiAllTime) kpiAllTime.textContent = `${payouts.summary.allTimeTotalHtg.toLocaleString("en-US")} HTG`;

  const tbody = document.getElementById("adminPayoutsBody");
  if (tbody) {
    if (payouts.rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="metric">Aucun promoteur enregistré.</td></tr>`;
    } else {
      tbody.innerHTML = payouts.rows
        .map(
          (r) => `
          <tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td><span class="mono gold">${escapeHtml(r.promoCode)}</span></td>
            <td class="mono">${r.periodFirstCount} <span class="metric">(${r.periodFirstHtg.toLocaleString("en-US")} HTG)</span></td>
            <td class="mono">${r.periodRenewalCount} <span class="metric">(${r.periodRenewalHtg.toLocaleString("en-US")} HTG)</span></td>
            <td class="mono gold"><strong>${r.periodTotalHtg.toLocaleString("en-US")} HTG</strong></td>
            <td class="mono positive">${r.allTimeTotalHtg.toLocaleString("en-US")} HTG</td>
            <td><button class="btn secondary btn-sm" type="button" data-payout-promoter="${escapeHtml(r.id)}">Détails</button></td>
          </tr>
        `
        )
        .join("");
    }
  }

  const eventsEl = document.getElementById("adminPayoutEventsList");
  if (eventsEl) {
    const visibleEvents =
      selectedPayoutPromoterId === "all"
        ? payouts.events
        : payouts.events.filter((ev) => ev.promoterId === selectedPayoutPromoterId);

    if (visibleEvents.length === 0) {
      eventsEl.innerHTML = `<div class="metric">Aucun paiement vérifié de client invité sur cette période.</div>`;
    } else {
      eventsEl.innerHTML = visibleEvents
        .map((ev) => {
          const dt = ev.paidAt ? new Date(ev.paidAt).toLocaleString([], { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
          return `
            <div class="note-item">
              <div class="note-item-head">
                <div>
                  <strong>${escapeHtml(ev.promoterName)} (${escapeHtml(ev.promoCode)})</strong>
                  <div class="signal-meta">Client : ${escapeHtml(ev.userEmail || ev.userName)} · ${escapeHtml(dt)}</div>
                </div>
                <span class="tag ${ev.isFirst ? "" : "sell"}" style="${ev.isFirst ? "" : "background:#1b2b42;color:#70a9ff"}">
                  ${escapeHtml(ev.typeLabel)} · +${ev.commissionHtg} HTG
                </span>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }
}

function renderPromotersModal() {
  const stats = buildPromoterStats(promotersBundle.promoters, promotersBundle.redemptions);
  const badge = document.getElementById("adminPromotersCountBadge");
  if (badge) {
    badge.textContent = String(stats.totalPromoters);
    badge.classList.toggle("hidden", stats.totalPromoters === 0);
  }

  const kpiCount = document.getElementById("kpiPromotersCount");
  const kpi30 = document.getElementById("kpiPromoters30d");
  const kpiTotal = document.getElementById("kpiPromotersTotal");
  if (kpiCount) kpiCount.textContent = String(stats.totalPromoters);
  if (kpi30) kpi30.textContent = String(stats.last30DaysTotal);
  if (kpiTotal) kpiTotal.textContent = String(stats.allTimeTotal);

  const missingEl = document.getElementById("adminPromotersMissingNotice");
  if (missingEl) {
    if (promotersBundle.missingTable) {
      missingEl.innerHTML = `Tables promoteurs absentes dans Supabase. Exécutez <code>supabase/migration_promoters.sql</code> dans Supabase → SQL Editor.`;
      missingEl.classList.remove("hidden");
    } else {
      missingEl.classList.add("hidden");
    }
  }

  const filterEl = document.getElementById("promoHistoryFilter");
  if (filterEl) {
    const options = [
      `<option value="all">Tous les promoteurs (${stats.totalPromoters})</option>`,
      ...stats.promoters.map(
        (p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.promoCode)})</option>`
      )
    ];
    filterEl.innerHTML = options.join("");
    const hasSelected = stats.promoters.some((p) => p.id === selectedPromoHistoryId);
    filterEl.value = hasSelected ? selectedPromoHistoryId : "all";
    selectedPromoHistoryId = filterEl.value;
  }

  const tbody = document.getElementById("adminPromotersBody");
  if (tbody) {
    if (stats.promoters.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="metric">Aucun promoteur inscrit pour le moment.</td></tr>`;
    } else {
      tbody.innerHTML = stats.promoters
        .map((p) => {
          const active = p.isActive !== false;
          return `
            <tr>
              <td><strong>${escapeHtml(p.name)}</strong></td>
              <td><span class="mono gold">${escapeHtml(p.promoCode)}</span></td>
              <td class="mono positive"><strong>${p.rolling30Days}</strong></td>
              <td class="mono">${p.totalSignups}</td>
              <td><span class="status ${active ? "active" : "cut"}">${active ? "Actif" : "Inactif"}</span></td>
              <td>
                <div class="inline-actions">
                  <button class="btn secondary btn-sm" type="button" data-promo-copy="${escapeHtml(p.promoCode)}">Copier</button>
                  <button class="btn secondary btn-sm" type="button" data-promo-history="${escapeHtml(p.id)}">Historique 30j</button>
                  <button class="btn ${active ? "danger" : ""} btn-sm" type="button" data-promo-toggle="${escapeHtml(p.id)}" data-promo-active="${active ? "1" : "0"}">${active ? "Couper" : "Activer"}</button>
                  <button class="btn danger btn-sm" type="button" data-promo-delete="${escapeHtml(p.id)}">Supprimer</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }

  const periodsEl = document.getElementById("adminPromoterPeriodsList");
  if (periodsEl) {
    const visiblePromoters =
      selectedPromoHistoryId === "all"
        ? stats.promoters
        : stats.promoters.filter((p) => p.id === selectedPromoHistoryId);

    if (visiblePromoters.length === 0) {
      periodsEl.innerHTML = `<div class="metric">Aucune historicité disponible.</div>`;
    } else {
      const fmtDate = (iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
      };
      periodsEl.innerHTML = visiblePromoters
        .map((p) => {
          const periodsHtml = p.periods
            .map((per) => {
              const emailsHtml =
                per.signups.length > 0
                  ? `<div class="notes-list" style="margin-top:8px;max-height:180px">
                      ${per.signups
                        .map(
                          (s) => `
                          <div class="kpi-head-row" style="padding:4px 0;border-top:1px solid var(--line)">
                            <span class="signal-meta" style="margin:0">${escapeHtml(s.userEmail || s.userName)} (${fmtDate(s.createdAt)})</span>
                            <button class="btn danger btn-sm" type="button" data-delete-redemption-id="${escapeHtml(s.id)}">Supprimer</button>
                          </div>
                        `
                        )
                        .join("")}
                    </div>`
                  : `<div class="signal-meta" style="margin-top:4px">Aucune inscription sur cette tranche de 30 jours.</div>`;
              return `
                <div class="note-item ${per.isCurrent ? "unread" : ""}">
                  <div class="note-item-head">
                    <div>
                      <strong>${escapeHtml(p.name)} · ${escapeHtml(p.promoCode)}</strong>
                      <div class="signal-meta">Tranche #${per.index} (30 jours) : ${fmtDate(per.startAt)} → ${fmtDate(per.endAt)} ${per.isCurrent ? "· En cours" : "· Archivée"}</div>
                    </div>
                    <span class="tag">${per.count} inscrit(s)</span>
                  </div>
                  ${emailsHtml}
                </div>
              `;
            })
            .join("");
          return periodsHtml;
        })
        .join("");
    }
  }
}

async function renderAll() {
  if (usingSupabase) {
    supabaseAdminData = await fetchAdminBundle();
  } else {
    state = loadState();
  }
  renderOverview();
  renderUsersTable();
  await renderSignals();
  renderPwaControl();
  await loadAdminNotes();
  await loadPromotersData();
}

function syncAdminPredictionCountdowns() {
  const timing = getPredictionTimingInfo();
  document.querySelectorAll("#admin-page-signals [data-entry-countdown]").forEach((el) => {
    el.classList.toggle("open", timing.inEntryWindow);
    el.classList.toggle("closed", !timing.inEntryWindow);
    el.textContent = timing.inEntryWindow
      ? `⏱ Démarrez : ${timing.entryTimerText}`
      : `⏸ Fenêtre 30s terminée · ${timing.nextPredictionText}`;
  });
  document.querySelectorAll("#admin-page-signals [data-next-pred-countdown]").forEach((el) => {
    el.textContent = `🔄 Nouvelle (1m) : ${timing.nextPredictionText}`;
  });
}

function startRealtimeSignalLoop() {
  stopRealtimeSignalLoop();
  signalIntervalId = window.setInterval(() => {
    if (!usingSupabase && !isAdminUnlockedLocal()) return;
    if (new Date().getSeconds() % 30 === 0) {
      renderAdminNotesList();
    }
    if (navigator.onLine) {
      const win = getCandleWindowInfo(selectedAdminTf);
      const timing = getPredictionTimingInfo();
      const timerEl = document.getElementById("adminNextSignalTimer");
      if (timerEl) {
        timerEl.textContent = `Nouvelle (1m) : ${timing.nextPredictionText} · ${win.tf} : ${win.remainingText}`;
      }
      syncAdminPredictionCountdowns();

      const candleChanged = lastAdminCandleMs !== null && win.candleStartMs !== lastAdminCandleMs;
      const minuteChanged = lastAdminMinuteBucket !== null && timing.cycleStartMs !== lastAdminMinuteBucket;
      const periodicLiveSync = timing.elapsedSec === 4 && lastAdminMinuteBucket !== null;
      if ((candleChanged || minuteChanged || periodicLiveSync) && !isAdminSignalsRefreshing) {
        isAdminSignalsRefreshing = true;
        renderUsersTable();
        renderSignals(true).finally(() => {
          isAdminSignalsRefreshing = false;
        });
      } else if (
        timing.elapsedSec > 4 &&
        timing.elapsedSec % 5 === 0 &&
        !isAdminSignalsRefreshing &&
        lastAdminMinuteBucket !== null
      ) {
        isAdminSignalsRefreshing = true;
        syncAdminMarketFeed(selectedAdminTf, true)
          .then(() => {
            if (focusedAdminPair) {
              renderRealChartInto(document.getElementById("adminFocusedChart"), focusedAdminPair, selectedAdminTf, {
                priceEl: document.getElementById("adminFocusedPrice"),
                deltaEl: document.getElementById("adminFocusedDelta"),
                tagEl: document.getElementById("adminFocusedTag")
              });
            }
          })
          .finally(() => {
            isAdminSignalsRefreshing = false;
          });
      }
    }
  }, 1000);
}

function stopRealtimeSignalLoop() {
  if (signalIntervalId) {
    clearInterval(signalIntervalId);
    signalIntervalId = null;
  }
}

async function applyUserAction(userId, action) {
  const users = getActiveAdminData().users || [];
  const user = users.find((u) => u.id === userId);
  if (!user) return;

  if (action === "delete") {
    if (currentAdminUserId && userId === currentAdminUserId) {
      showAdminNotice("Impossible de supprimer votre propre compte administrateur.");
      return;
    }
    const ok = window.confirm(
      `Supprimer DÉFINITIVEMENT le compte de ${user.email} ? Toutes ses données, abonnements et accès seront supprimés de façon irréversible.`
    );
    if (!ok) return;
    if (usingSupabase) {
      try {
        await adminDeleteUserAccountDb(userId);
        showAdminNotice(`Compte supprimé définitivement : ${user.email}.`);
        await renderAll();
      } catch (err) {
        showAdminNotice(`Erreur suppression compte : ${err.message}`);
      }
      return;
    }
    state.users = (state.users || []).filter((u) => u.id !== userId);
    state.payments = (state.payments || []).filter((p) => p.userId !== userId && p.userEmail !== user.email);
    state.promoRedemptions = (state.promoRedemptions || []).filter((r) => r.userId !== userId && r.userEmail !== user.email);
    saveState(state);
    showAdminNotice(`Compte supprimé définitivement (démo) : ${user.email}.`);
    await renderAll();
    return;
  }

  if (usingSupabase) {
    try {
      await adminUserActionDb(userId, user.latestSubscriptionId, action);
      showAdminNotice(`Action appliquée pour ${user.email}.`);
      await renderAll();
    } catch (err) {
      showAdminNotice(`Erreur action utilisateur : ${err.message}`);
    }
    return;
  }

  const now = Date.now();
  if (action === "activate30" || action === "activate365") {
    const days = action === "activate365" ? 365 : 30;
    const plan = action === "activate365" ? PLANS.annual : PLANS.first;
    user.planKey = plan.key;
    user.planLabel = plan.label;
    user.status = "active";
    user.startedAt = new Date(now).toISOString();
    user.expiresAt = new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
    user.amountLabel = `${plan.htg.toLocaleString("en-US")} HTG`;
    user.history.unshift({
      id: "hist-" + now,
      planLabel: plan.label,
      amountLabel: user.amountLabel,
      method: user.method || "Admin",
      status: "active",
      startedAt: user.startedAt,
      expiresAt: user.expiresAt
    });
  } else if (action === "cut") {
    user.status = "cut";
    if (user.history[0]) user.history[0].status = "cut";
  } else if (action === "reactivate") {
    const hasFuture = user.expiresAt && new Date(user.expiresAt).getTime() > now;
    user.status = hasFuture ? "active" : "expired";
    if (user.history[0]) user.history[0].status = user.status;
  }

  saveState(state);
  await renderAll();
}

async function applyPaymentAction(payId, action) {
  const payments = getActiveAdminData().payments || [];
  const pay = payments.find((p) => p.id === payId);
  if (!pay) return;

  if (action === "delete") {
    const ok = window.confirm(`Supprimer ce paiement (${pay.amountLabel} · ${pay.userEmail}) de l’historique ?`);
    if (!ok) return;
    if (usingSupabase) {
      try {
        await adminDeletePaymentDb(payId);
        showAdminNotice("Paiement supprimé de l’historique.");
        await renderAll();
      } catch (err) {
        showAdminNotice(`Erreur suppression paiement : ${err.message}`);
      }
      return;
    }
    state.payments = (state.payments || []).filter((p) => p.id !== payId);
    saveState(state);
    showAdminNotice("Paiement supprimé de l’historique.");
    await renderAll();
    return;
  }

  if (usingSupabase) {
    try {
      await adminPaymentActionDb(pay, action);
      showAdminNotice(`Paiement mis à jour (${action === "verify" ? "validé" : "refusé"}).`);
      await renderAll();
    } catch (err) {
      showAdminNotice(`Erreur paiement : ${err.message}`);
    }
    return;
  }

  pay.status = action === "verify" ? "verified" : "rejected";
  pay.verifiedAt = action === "verify" ? new Date().toISOString() : null;
  const user = state.users.find((u) => u.id === pay.userId || u.email === pay.userEmail);
  if (user && action === "verify") {
    const now = Date.now();
    user.status = "active";
    user.startedAt = new Date(now).toISOString();
    user.expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    if (user.history[0]) {
      user.history[0].status = "active";
      user.history[0].startedAt = user.startedAt;
      user.history[0].expiresAt = user.expiresAt;
    }
  }
  saveState(state);
  await renderAll();
}

// Navigation & controls
document.getElementById("language").addEventListener("change", (event) => {
  setLang(event.target.value);
  updateNetworkStatus();
});

document.querySelectorAll("#adminNav button").forEach((btn) => {
  btn.addEventListener("click", () => showAdminPage(btn.dataset.page));
});

document.getElementById("adminLoginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const email = document.getElementById("adminEmailInput").value.trim().toLowerCase();
  const code = document.getElementById("adminCodeInput").value.trim();
  const errEl = document.getElementById("adminGateError");

  if (email === DEMO_ADMIN_EMAIL && code === DEMO_ADMIN_CODE) {
    if (errEl) errEl.classList.add("hidden");
    setAdminUnlockedLocal(true);
  } else if (errEl) {
    errEl.classList.remove("hidden");
  }
});

document.getElementById("adminDemoUnlockBtn").addEventListener("click", () => {
  setAdminUnlockedLocal(true);
});

document.getElementById("adminLogoutBtn").addEventListener("click", async () => {
  if (usingSupabase) {
    if (unsubscribeAdminRealtime) {
      unsubscribeAdminRealtime();
      unsubscribeAdminRealtime = null;
    }
    await signOutUser();
    window.location.replace("./");
    return;
  }
  setAdminUnlockedLocal(false);
});

document.getElementById("adminUserSearch").addEventListener("input", (event) => {
  searchQuery = event.target.value;
  renderUsersTable();
});

document.querySelectorAll("[data-user-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    userFilter = btn.dataset.userFilter;
    document.querySelectorAll("[data-user-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.userFilter === userFilter);
    });
    renderUsersTable();
  });
});

document.getElementById("adminUsersBody").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-user-action]");
  if (!btn) return;
  applyUserAction(btn.dataset.userId, btn.dataset.userAction);
});

document.getElementById("adminRecentPayments").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-pay-action]");
  if (!btn) return;
  applyPaymentAction(btn.dataset.payId, btn.dataset.payAction);
});

document.getElementById("refreshSignalsBtn").addEventListener("click", () => renderSignals(true));

const adminTfSelect = document.getElementById("adminTfSelect");
if (adminTfSelect) {
  adminTfSelect.addEventListener("change", (event) => {
    selectedAdminTf = event.target.value;
    lastAdminCandleMs = null;
    renderSignals(false);
  });
}

const adminMarketFilterEl = document.getElementById("adminMarketFilter");
if (adminMarketFilterEl) {
  adminMarketFilterEl.addEventListener("change", (event) => {
    selectedAdminMarket = event.target.value;
    renderSignals(false);
  });
}

const adminSwitchBarEl = document.getElementById("adminMarketSwitchBar");
if (adminSwitchBarEl) {
  adminSwitchBarEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-admin-market]");
    if (!btn) return;
    selectedAdminMarket = btn.dataset.adminMarket;
    renderSignals(false);
  });
}

const adminFocusedPairsEl = document.getElementById("adminFocusedPairs");
if (adminFocusedPairsEl) {
  adminFocusedPairsEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-focused-pair]");
    if (!btn) return;
    focusedAdminPair = btn.dataset.focusedPair;
    selectedAdminPair = focusedAdminPair;
    renderSignals(false);
  });
}

const adminPrecisionBtn = document.getElementById("adminPrecisionToggle");
if (adminPrecisionBtn) {
  adminPrecisionBtn.addEventListener("click", () => {
    adminSelectivityMode =
      adminSelectivityMode === "permissive20"
        ? "active50"
        : adminSelectivityMode === "active50"
          ? "strict"
          : "permissive20";
    adminPrecisionBtn.textContent =
      adminSelectivityMode === "strict"
        ? "🎯 Strict : ON"
        : adminSelectivityMode === "active50"
          ? "⚡ Seuil >50%"
          : "⚡ Seuil ≥20%";
    adminPrecisionBtn.classList.toggle("active", adminSelectivityMode === "strict");
    renderSignals(true);
  });
}

const adminPairFilterEl = document.getElementById("adminPairFilter");
if (adminPairFilterEl) {
  adminPairFilterEl.addEventListener("change", (event) => {
    selectedAdminPair = event.target.value;
    focusedAdminPair = selectedAdminPair;
    renderSignals(false);
  });
}

const syncAiBtn = document.getElementById("syncAiToDbBtn");
if (syncAiBtn) {
  syncAiBtn.addEventListener("click", async () => {
    if (!usingSupabase) return;
    const cfg = getActiveAdminData().pwaConfig;
    const resolvedPair = resolveActivePair(focusedAdminPair || selectedAdminPair);
    const snapshot = generateAutonomousSignals(cfg, selectedAdminTf, false, {
      selectivityMode: adminSelectivityMode,
      marketFilter: selectedAdminMarket,
      pairFilter: resolvedPair
    });
    if (!snapshot) {
      showAdminNotice("Connexion internet requise pour analyser le marché.");
      return;
    }
    try {
      const inserts = [
        ...snapshot.pocketOption.filter((s) => s.isTrade).map((s) =>
          adminPublishSignalDb({
            market: "pocket_option",
            pair: s.pair,
            timeframe: s.timeframe,
            direction: s.action,
            confidence: s.confidence
          })
        ),
        ...snapshot.forex.filter((s) => s.isTrade).map((s) =>
          adminPublishSignalDb({
            market: "forex",
            pair: s.pair,
            direction: s.action,
            entry_price: s.entry,
            take_profit: s.tp,
            stop_loss: s.sl,
            confidence: s.confidence
          })
        )
      ];
      if (!inserts.length) {
        showAdminNotice("Aucun signal actif à publier (conditions filtrées en NO TRADE ou flux non synchronisé).");
        return;
      }
      await Promise.all(inserts);
      showAdminNotice("Analyse IA du marché enregistrée dans Supabase.");
    } catch (err) {
      showAdminNotice(`Erreur synchronisation IA : ${err.message}`);
    }
  });
}

document.getElementById("toggleMaintenanceBtn").addEventListener("click", async () => {
  const cfg = getActiveAdminData().pwaConfig;
  const nextVal = !cfg.maintenanceMode;
  try {
    if (usingSupabase) {
      await adminUpdatePwaConfigDb({ maintenanceMode: nextVal });
    } else {
      state.pwaConfig.maintenanceMode = nextVal;
      saveState(state);
    }
    showAdminNotice(nextVal ? "Mode maintenance activé." : "Plateforme ouverte aux clients.");
    await renderAll();
  } catch (err) {
    showAdminNotice(`Erreur maintenance : ${err.message}`);
  }
});

document.getElementById("togglePocketBtn").addEventListener("click", async () => {
  const cfg = getActiveAdminData().pwaConfig;
  const nextVal = !cfg.pocketOptionEnabled;
  try {
    if (usingSupabase) {
      await adminUpdatePwaConfigDb({ pocketOptionEnabled: nextVal });
    } else {
      state.pwaConfig.pocketOptionEnabled = nextVal;
      saveState(state);
    }
    showAdminNotice(`Flux Pocket Option ${nextVal ? "activé" : "coupé"}.`);
    await renderAll();
  } catch (err) {
    showAdminNotice(`Erreur flux Pocket Option : ${err.message}`);
  }
});

document.getElementById("toggleForexBtn").addEventListener("click", async () => {
  const cfg = getActiveAdminData().pwaConfig;
  const nextVal = !cfg.forexEnabled;
  try {
    if (usingSupabase) {
      await adminUpdatePwaConfigDb({ forexEnabled: nextVal });
    } else {
      state.pwaConfig.forexEnabled = nextVal;
      saveState(state);
    }
    showAdminNotice(`Flux Forex ${nextVal ? "activé" : "coupé"}.`);
    await renderAll();
  } catch (err) {
    showAdminNotice(`Erreur flux Forex : ${err.message}`);
  }
});

document.getElementById("saveGlobalNoticeBtn").addEventListener("click", async () => {
  const val = document.getElementById("globalNoticeInput").value.trim();
  try {
    if (usingSupabase) {
      await adminUpdatePwaConfigDb({ globalNotice: val });
    } else {
      state.pwaConfig.globalNotice = val;
      saveState(state);
    }
    showAdminNotice(val ? "Annonce globale mise à jour." : "Annonce globale effacée.");
    await renderAll();
  } catch (err) {
    showAdminNotice(`Erreur annonce globale : ${err.message}`);
  }
});

document.getElementById("forceSwUpdateBtn").addEventListener("click", async () => {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg) {
    await reg.update();
    if (reg.waiting) {
      reg.waiting.postMessage({ type: "SKIP_WAITING" });
    }
    renderPwaControl();
  }
});

document.getElementById("clearCacheBtn").addEventListener("click", async () => {
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    renderPwaControl();
  }
});

document.getElementById("resetDemoBtn").addEventListener("click", async () => {
  state = resetDemoState();
  await renderAll();
});

const resetRevenueBtn = document.getElementById("resetRevenueBtn");
if (resetRevenueBtn) {
  resetRevenueBtn.addEventListener("click", async () => {
    const ok = window.confirm(
      "Voulez-vous vraiment réinitialiser le compteur du revenu total (argent entré) à 0 HTG ? L’historique des paiements et les commissions promoteurs restent conservés."
    );
    if (!ok) return;

    const nowIso = new Date().toISOString();
    try {
      if (usingSupabase) {
        const res = await adminResetRevenueDb(nowIso);
        showAdminNotice(
          res.syncedToDb
            ? "Compteur d’argent entré réinitialisé à 0 HTG (synchronisé)."
            : "Compteur d’argent entré réinitialisé à 0 HTG sur cet appareil (exécutez supabase/migration_revenue_reset.sql pour synchroniser sur tous vos appareils)."
        );
      } else {
        state.pwaConfig.revenueResetAt = nowIso;
        saveState(state);
        showAdminNotice("Compteur d’argent entré réinitialisé à 0 HTG.");
      }
      await renderAll();
    } catch (err) {
      showAdminNotice(`Erreur réinitialisation revenu : ${err.message}`);
    }
  });
}

const adminNotesBtn = document.getElementById("adminNotesBtn");
const adminNotesModal = document.getElementById("adminNotesModal");
const adminNotesCloseBtn = document.getElementById("adminNotesCloseBtn");
const adminNoteForm = document.getElementById("adminNoteForm");
const adminNoteFeedback = document.getElementById("adminNoteFeedback");
const adminNotesList = document.getElementById("adminNotesList");

if (adminNotesBtn && adminNotesModal) {
  adminNotesBtn.addEventListener("click", async () => {
    if (adminNoteFeedback) adminNoteFeedback.classList.add("hidden");
    await loadAdminNotes();
    adminNotesModal.classList.remove("hidden");
    const msgEl = document.getElementById("adminNoteMessage");
    if (msgEl) msgEl.focus();
  });

  adminNotesModal.addEventListener("click", (event) => {
    if (event.target === adminNotesModal) adminNotesModal.classList.add("hidden");
  });

  if (adminNotesCloseBtn) {
    adminNotesCloseBtn.addEventListener("click", () => adminNotesModal.classList.add("hidden"));
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !adminNotesModal.classList.contains("hidden")) {
      adminNotesModal.classList.add("hidden");
    }
  });
}

if (adminNoteForm) {
  adminNoteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const titleInput = document.getElementById("adminNoteTitle");
    const msgInput = document.getElementById("adminNoteMessage");
    const title = titleInput ? titleInput.value.trim() : "";
    const message = msgInput ? msgInput.value.trim() : "";

    if (!message) return;

    try {
      if (usingSupabase) {
        await adminCreateNoteDb(title, message, currentAdminUserId);
      } else {
        const now = Date.now();
        state.adminNotes = pruneExpiredNotes(state.adminNotes);
        state.adminNotes.unshift({
          id: "note-" + now,
          title,
          message,
          createdAt: new Date(now).toISOString(),
          expiresAt: new Date(now + NOTE_TTL_MS).toISOString()
        });
        saveState(state);
      }
      if (titleInput) titleInput.value = "";
      if (msgInput) msgInput.value = "";
      if (adminNoteFeedback) {
        adminNoteFeedback.textContent = "Message exécuté et publié aux notifications clients (suppression auto dans 72h).";
        adminNoteFeedback.classList.remove("hidden");
      }
      await loadAdminNotes();
    } catch (err) {
      if (adminNoteFeedback) {
        adminNoteFeedback.textContent = `Erreur : ${err.message}`;
        adminNoteFeedback.classList.remove("hidden");
      }
    }
  });
}

if (adminNotesList) {
  adminNotesList.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-delete-note-id]");
    if (!btn) return;
    const noteId = btn.dataset.deleteNoteId;
    try {
      if (usingSupabase) {
        await adminDeleteNoteDb(noteId);
      } else {
        state.adminNotes = (state.adminNotes || []).filter((n) => n.id !== noteId);
        saveState(state);
      }
      await loadAdminNotes();
    } catch (err) {
      showAdminNotice(`Erreur suppression note : ${err.message}`);
    }
  });
}

const adminAddPromoterBtn = document.getElementById("adminAddPromoterBtn");
const adminAddPromoterModal = document.getElementById("adminAddPromoterModal");
const adminAddPromoterCloseBtn = document.getElementById("adminAddPromoterCloseBtn");
const adminPromoterForm = document.getElementById("adminPromoterForm");
const generatedPromoBox = document.getElementById("generatedPromoBox");
const generatedPromoOwner = document.getElementById("generatedPromoOwner");
const generatedPromoCodeInput = document.getElementById("generatedPromoCodeInput");
const copyGeneratedPromoBtn = document.getElementById("copyGeneratedPromoBtn");
const adminPromoterFeedback = document.getElementById("adminPromoterFeedback");

if (adminAddPromoterBtn && adminAddPromoterModal) {
  adminAddPromoterBtn.addEventListener("click", () => {
    if (generatedPromoBox) generatedPromoBox.classList.add("hidden");
    if (adminPromoterFeedback) adminPromoterFeedback.classList.add("hidden");
    adminAddPromoterModal.classList.remove("hidden");
    const nameEl = document.getElementById("promoterNameInput");
    if (nameEl) nameEl.focus();
  });
  adminAddPromoterModal.addEventListener("click", (event) => {
    if (event.target === adminAddPromoterModal) adminAddPromoterModal.classList.add("hidden");
  });
  if (adminAddPromoterCloseBtn) {
    adminAddPromoterCloseBtn.addEventListener("click", () => adminAddPromoterModal.classList.add("hidden"));
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !adminAddPromoterModal.classList.contains("hidden")) {
      adminAddPromoterModal.classList.add("hidden");
    }
  });
}

if (adminPromoterForm) {
  adminPromoterForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nameInput = document.getElementById("promoterNameInput");
    const name = nameInput ? nameInput.value.trim() : "";
    if (!name) return;

    try {
      let created;
      if (usingSupabase) {
        created = await adminCreatePromoterDb(name, generatePromoCode, currentAdminUserId);
      } else {
        if (!Array.isArray(state.promoters)) state.promoters = [];
        const code = generatePromoCode(
          name,
          state.promoters.map((p) => p.promoCode)
        );
        created = {
          id: "prm-" + Date.now(),
          name,
          promoCode: code,
          isActive: true,
          createdAt: new Date().toISOString()
        };
        state.promoters.unshift(created);
        saveState(state);
      }

      if (nameInput) nameInput.value = "";
      if (generatedPromoOwner) generatedPromoOwner.textContent = `Promoteur : ${created.name}`;
      if (generatedPromoCodeInput) generatedPromoCodeInput.value = created.promoCode;
      if (generatedPromoBox) generatedPromoBox.classList.remove("hidden");
      if (adminPromoterFeedback) adminPromoterFeedback.classList.add("hidden");
      await loadPromotersData();
    } catch (err) {
      if (adminPromoterFeedback) {
        adminPromoterFeedback.textContent = `Erreur : ${err.message}`;
        adminPromoterFeedback.classList.remove("hidden");
      }
    }
  });
}

if (copyGeneratedPromoBtn && generatedPromoCodeInput) {
  copyGeneratedPromoBtn.addEventListener("click", async () => {
    const code = generatedPromoCodeInput.value;
    try {
      await navigator.clipboard.writeText(code);
      copyGeneratedPromoBtn.textContent = "✓ Copié";
      setTimeout(() => {
        copyGeneratedPromoBtn.textContent = "Copier";
      }, 2000);
    } catch {
      generatedPromoCodeInput.select();
    }
  });
}

const adminPromotersStatsBtn = document.getElementById("adminPromotersStatsBtn");
const adminPromotersStatsModal = document.getElementById("adminPromotersStatsModal");
const adminPromotersStatsCloseBtn = document.getElementById("adminPromotersStatsCloseBtn");
const promoHistoryFilter = document.getElementById("promoHistoryFilter");
const adminPromotersBody = document.getElementById("adminPromotersBody");

if (adminPromotersStatsBtn && adminPromotersStatsModal) {
  adminPromotersStatsBtn.addEventListener("click", async () => {
    await loadPromotersData();
    adminPromotersStatsModal.classList.remove("hidden");
  });
  adminPromotersStatsModal.addEventListener("click", (event) => {
    if (event.target === adminPromotersStatsModal) adminPromotersStatsModal.classList.add("hidden");
  });
  if (adminPromotersStatsCloseBtn) {
    adminPromotersStatsCloseBtn.addEventListener("click", () => adminPromotersStatsModal.classList.add("hidden"));
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !adminPromotersStatsModal.classList.contains("hidden")) {
      adminPromotersStatsModal.classList.add("hidden");
    }
  });
}

if (promoHistoryFilter) {
  promoHistoryFilter.addEventListener("change", (event) => {
    selectedPromoHistoryId = event.target.value;
    renderPromotersModal();
  });
}

if (adminPromotersBody) {
  adminPromotersBody.addEventListener("click", async (event) => {
    const copyBtn = event.target.closest("[data-promo-copy]");
    if (copyBtn) {
      const code = copyBtn.dataset.promoCopy;
      try {
        await navigator.clipboard.writeText(code);
        copyBtn.textContent = "✓";
        setTimeout(() => {
          copyBtn.textContent = "Copier";
        }, 1500);
      } catch {
        showAdminNotice(`Code promo : ${code}`);
      }
      return;
    }

    const histBtn = event.target.closest("[data-promo-history]");
    if (histBtn) {
      selectedPromoHistoryId = histBtn.dataset.promoHistory;
      renderPromotersModal();
      return;
    }

    const toggleBtn = event.target.closest("[data-promo-toggle]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.promoToggle;
      const currentlyActive = toggleBtn.dataset.promoActive === "1";
      try {
        if (usingSupabase) {
          await adminTogglePromoterDb(id, !currentlyActive);
        } else {
          const item = (state.promoters || []).find((p) => p.id === id);
          if (item) item.isActive = !currentlyActive;
          saveState(state);
        }
        await loadPromotersData();
      } catch (err) {
        showAdminNotice(`Erreur statut promoteur : ${err.message}`);
      }
      return;
    }

    const delBtn = event.target.closest("[data-promo-delete]");
    if (delBtn) {
      const id = delBtn.dataset.promoDelete;
      try {
        if (usingSupabase) {
          await adminDeletePromoterDb(id);
        } else {
          state.promoters = (state.promoters || []).filter((p) => p.id !== id);
          state.promoRedemptions = (state.promoRedemptions || []).filter((r) => r.promoterId !== id);
          saveState(state);
        }
        await loadPromotersData();
      } catch (err) {
        showAdminNotice(`Erreur suppression promoteur : ${err.message}`);
      }
    }
  });
}

const adminPromoterPayoutsBtn = document.getElementById("adminPromoterPayoutsBtn");
const adminPromoterPayoutsModal = document.getElementById("adminPromoterPayoutsModal");
const adminPromoterPayoutsCloseBtn = document.getElementById("adminPromoterPayoutsCloseBtn");
const payoutMonthSelect = document.getElementById("payoutMonthSelect");
const payoutPromoterFilter = document.getElementById("payoutPromoterFilter");
const adminPayoutsBody = document.getElementById("adminPayoutsBody");
const clearPaymentsHistoryBtn = document.getElementById("clearPaymentsHistoryBtn");
const clearPromoRedemptionsBtn = document.getElementById("clearPromoRedemptionsBtn");
const adminPromoterPeriodsList = document.getElementById("adminPromoterPeriodsList");

if (clearPaymentsHistoryBtn) {
  clearPaymentsHistoryBtn.addEventListener("click", async () => {
    const ok = window.confirm(
      "Supprimer TOUTE l’historicité des paiements ? Cette action est irréversible."
    );
    if (!ok) return;
    try {
      if (usingSupabase) {
        await adminClearPaymentsHistoryDb();
      } else {
        state.payments = [];
        saveState(state);
      }
      showAdminNotice("Historicité des paiements supprimée.");
      await renderAll();
    } catch (err) {
      showAdminNotice(`Erreur suppression paiements : ${err.message}`);
    }
  });
}

if (clearPromoRedemptionsBtn) {
  clearPromoRedemptionsBtn.addEventListener("click", async () => {
    const scopeText =
      selectedPromoHistoryId === "all"
        ? "TOUTE l’historicité des personnes inscrites via code promo"
        : "l’historicité des personnes inscrites pour ce promoteur";
    const ok = window.confirm(`Supprimer ${scopeText} ? Cette action est irréversible.`);
    if (!ok) return;
    try {
      if (usingSupabase) {
        await adminClearPromoRedemptionsDb(selectedPromoHistoryId);
      } else {
        state.promoRedemptions =
          selectedPromoHistoryId === "all"
            ? []
            : (state.promoRedemptions || []).filter((r) => r.promoterId !== selectedPromoHistoryId);
        saveState(state);
      }
      showAdminNotice("Historicité des personnes inscrites supprimée.");
      await loadPromotersData();
    } catch (err) {
      showAdminNotice(`Erreur suppression historicité : ${err.message}`);
    }
  });
}

if (adminPromoterPeriodsList) {
  adminPromoterPeriodsList.addEventListener("click", async (event) => {
    const delBtn = event.target.closest("[data-delete-redemption-id]");
    if (!delBtn) return;
    const redId = delBtn.dataset.deleteRedemptionId;
    if (!window.confirm("Supprimer cette inscription de l’historicité ?")) return;
    try {
      if (usingSupabase) {
        await adminDeletePromoRedemptionDb(redId);
      } else {
        state.promoRedemptions = (state.promoRedemptions || []).filter((r) => r.id !== redId);
        saveState(state);
      }
      await loadPromotersData();
    } catch (err) {
      showAdminNotice(`Erreur suppression inscription : ${err.message}`);
    }
  });
}

if (adminPromoterPayoutsBtn && adminPromoterPayoutsModal) {
  adminPromoterPayoutsBtn.addEventListener("click", async () => {
    await renderAll();
    adminPromoterPayoutsModal.classList.remove("hidden");
  });
  adminPromoterPayoutsModal.addEventListener("click", (event) => {
    if (event.target === adminPromoterPayoutsModal) adminPromoterPayoutsModal.classList.add("hidden");
  });
  if (adminPromoterPayoutsCloseBtn) {
    adminPromoterPayoutsCloseBtn.addEventListener("click", () => adminPromoterPayoutsModal.classList.add("hidden"));
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !adminPromoterPayoutsModal.classList.contains("hidden")) {
      adminPromoterPayoutsModal.classList.add("hidden");
    }
  });
}

if (payoutMonthSelect) {
  payoutMonthSelect.addEventListener("change", (event) => {
    selectedPayoutMonth = event.target.value;
    renderPromoterPayoutsModal();
  });
}

if (payoutPromoterFilter) {
  payoutPromoterFilter.addEventListener("change", (event) => {
    selectedPayoutPromoterId = event.target.value;
    renderPromoterPayoutsModal();
  });
}

if (adminPayoutsBody) {
  adminPayoutsBody.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-payout-promoter]");
    if (!btn) return;
    selectedPayoutPromoterId = btn.dataset.payoutPromoter;
    renderPromoterPayoutsModal();
  });
}

window.addEventListener("online", renderSignals);
window.addEventListener("offline", renderSignals);
if (!usingSupabase) {
  subscribeState((nextState) => {
    state = nextState;
    if (isAdminUnlockedLocal()) renderAll();
  });
}

async function bootstrapAdmin() {
  initSavedLang();
  initPWA();
  initMarketWatch();
  if (usingSupabase) {
    const ctx = await getAuthContext();
    if (!ctx.user || !ctx.isAdmin) {
      window.location.replace("./?page=account");
      return;
    }
    currentAdminUserId = ctx.user.id;
    const gate = document.getElementById("adminAuthGate");
    const shell = document.getElementById("adminShell");
    const logoutBtn = document.getElementById("adminLogoutBtn");
    if (gate) gate.classList.add("hidden");
    if (shell) shell.classList.remove("hidden");
    if (logoutBtn) logoutBtn.textContent = "Déconnexion";
    const remoteLogs = await fetchSignalLogsDb();
    mergeRemoteSignalLogs(remoteLogs);
    await renderAll();
    unsubscribeAdminRealtime = await subscribeAdminRealtime(() => renderAll());
    startRealtimeSignalLoop();
    return;
  }
  syncAuthGateLocal();
}

bootstrapAdmin();
