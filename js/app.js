import { setLang, initSavedLang, translations } from "./i18n.js";
import { initPWA, updateNetworkStatus } from "./pwa.js";
import { initMarketWatch, renderMarketWatch, renderRealChartInto, setRealMarketFeed, getMarketFeedStatus, renderFocusedMarketView, resolveActivePair } from "./market.js";
import {
  generateAutonomousSignals,
  getCandleWindowInfo,
  getPredictionTimingInfo,
  getSignalHistory,
  getLastVerification,
  clearClientPredictionHistory,
  playSignalChime
} from "./ai-engine.js";
import { getPerformanceReport, mergeRemoteSignalLogs } from "./performance-engine.js";
import { isSupabaseConfigured, PAYMENT_CONTACT, PROMOTER_CONTACT } from "./config.js";
import {
  PLANS,
  loadState,
  saveState,
  subscribeState,
  formatRemainingTime,
  pruneExpiredNotes,
  formatNoteCountdown
} from "./store.js";
import {
  getAuthContext,
  signInWithPassword,
  signUpWithEmail,
  signOutUser,
  fetchPwaConfigDb,
  fetchClientBundle,
  submitClientPaymentDb,
  fetchRealtimeMarketBundle,
  fetchSignalLogsDb,
  fetchAdminNotesDb,
  subscribePublicNotesRealtime,
  subscribeClientRealtime,
  validatePromoCodeDb
} from "./supabase-client.js";

const CLIENT_SESSION_KEY = "astratrade_client_email_v1";
const READ_NOTES_KEY = "astratrade_read_notes_v1";
const PINNED_PROMOTER_NOTE_ID = "pinned-promoter-whatsapp-v1";

let state = loadState();
let authUser = null;
let supabaseBundle = null;
let activeAdminNotes = [];
let selectedPlanKey = null;
let returnToPlansAfterAuth = false;
let selectedSignalTf = "M1";
let selectedMarketFilter = "pocket_option";
let selectedPairFilter = "";
let focusedClientPair = "";
let clientSelectivityMode = "permissive20";
let lastClientCandleMs = null;
let lastClientMinuteBucket = null;
let isClientSignalsRefreshing = false;
let signalAlertEnabled = false;
let countdownTimerId = null;
let signalsTimerId = null;
let notesTimerId = null;
let unsubscribeRealtime = null;
let unsubscribePublicNotes = null;
const usingSupabase = isSupabaseConfigured();

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getReadNoteIds() {
  try {
    const raw = localStorage.getItem(READ_NOTES_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveReadNoteIds(ids) {
  try {
    localStorage.setItem(READ_NOTES_KEY, JSON.stringify(ids));
  } catch {
    // Ignore private mode storage errors
  }
}

function renderNotifBadge() {
  const btn = document.getElementById("clientNotifBtn");
  const badge = document.getElementById("clientNotifBadge");
  const dot = document.getElementById("clientNotifDot");
  if (!btn || !badge) return;

  activeAdminNotes = pruneExpiredNotes(activeAdminNotes);
  const readSet = new Set(getReadNoteIds());
  const allNoteIds = [PINNED_PROMOTER_NOTE_ID, ...activeAdminNotes.map((n) => n.id)];
  const unreadCount = allNoteIds.filter((id) => !readSet.has(id)).length;

  badge.textContent = String(unreadCount);
  badge.classList.toggle("hidden", unreadCount === 0);
  if (dot) {
    dot.classList.toggle("hidden", unreadCount === 0);
  }
  btn.classList.toggle("has-unread", unreadCount > 0);
}

function renderPinnedPromoterNotice(dict, isUnread = false) {
  const waDigits = String(PROMOTER_CONTACT.whatsappLinkNumber || "50936882966").replace(/[^\d]/g, "");
  const waDisplay = PROMOTER_CONTACT.whatsappDisplay || "+50936882966";
  const waMsg = encodeURIComponent("Bonjour ASTRATRADE AI, je souhaite devenir promoteur.");
  const badgeText = dict.pinnedBadge || "📌 Épinglé · Permanent";
  const titleText = dict.pinnedPromoterTitle || "Devenir Promoteur ASTRATRADE AI";
  const bodyText =
    dict.pinnedPromoterMsg ||
    "Si vous voulez devenir notre promoteur, contactez-nous sur WhatsApp.";
  const btnText = dict.pinnedPromoterBtn || `WhatsApp (${waDisplay})`;

  return `
    <div class="note-item pinned ${isUnread ? "unread" : ""}">
      <div class="note-item-head">
        <strong>${escapeHtml(titleText)}</strong>
        <span class="inline-actions" style="gap:6px">
          ${isUnread ? `<span class="tag">Nouveau</span>` : ""}
          <span class="tag">${escapeHtml(badgeText)}</span>
        </span>
      </div>
      <p class="note-body">${escapeHtml(bodyText)}</p>
      <div class="inline-actions" style="margin-top:10px">
        <a class="btn btn-whatsapp btn-sm" href="https://wa.me/${waDigits}?text=${waMsg}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">
          <svg viewBox="0 0 32 32" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M16 3C8.82 3 3 8.82 3 16c0 2.3.6 4.54 1.74 6.5L3 29l6.68-1.71A12.94 12.94 0 0 0 16 29c7.18 0 13-5.82 13-13S23.18 3 16 3zm0 23.6c-2.02 0-4-.54-5.73-1.56l-.41-.24-3.96 1.01 1.06-3.86-.27-.4A10.56 10.56 0 0 1 5.4 16c0-5.85 4.75-10.6 10.6-10.6 5.85 0 10.6 4.75 10.6 10.6 0 5.85-4.75 10.6-10.6 10.6zm5.82-7.95c-.32-.16-1.89-.93-2.18-1.04-.29-.11-.5-.16-.72.16-.21.32-.83 1.04-1.01 1.25-.19.21-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.59-.95-.85-1.59-1.9-1.78-2.22-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.19.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.72-1.73-.99-2.37-.26-.62-.53-.54-.72-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.12 1.09-1.12 2.66s1.15 3.09 1.31 3.3c.16.21 2.26 3.45 5.47 4.84.76.33 1.36.53 1.82.68.77.24 1.47.21 2.02.13.62-.09 1.89-.77 2.16-1.52.27-.75.27-1.39.19-1.52-.08-.13-.29-.21-.61-.37z"/>
          </svg>
          <span>${escapeHtml(btnText)}</span>
        </a>
      </div>
    </div>
  `;
}

function renderNotifModalList(highlightUnreadIds = new Set()) {
  const listEl = document.getElementById("clientNotifList");
  if (!listEl) return;

  activeAdminNotes = pruneExpiredNotes(activeAdminNotes);
  const dict = translations[getLangKey()] || translations.fr;
  const pinnedHtml = renderPinnedPromoterNotice(dict, highlightUnreadIds.has(PINNED_PROMOTER_NOTE_ID));

  if (activeAdminNotes.length === 0) {
    listEl.innerHTML = `${pinnedHtml}<div class="notice">${escapeHtml(dict.noNotifications || "Aucune autre notification active pour le moment.")}</div>`;
    return;
  }

  const notesHtml = activeAdminNotes
    .map((n) => {
      const isUnread = highlightUnreadIds.has(n.id);
      const sentStr = n.createdAt
        ? new Date(n.createdAt).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";
      const remStr = formatNoteCountdown(n.expiresAt);
      return `
        <div class="note-item ${isUnread ? "unread" : ""}">
          <div class="note-item-head">
            <strong>${escapeHtml(n.title || "ASTRATRADE AI")}</strong>
            <span class="signal-meta" style="margin-top:0">
              ${isUnread ? `<span class="tag" style="margin-right:6px">Nouveau</span>` : ""}
              ${escapeHtml(sentStr)} · Expire dans ${escapeHtml(remStr)}
            </span>
          </div>
          <p class="note-body">${escapeHtml(n.message)}</p>
        </div>
      `;
    })
    .join("");

  listEl.innerHTML = pinnedHtml + notesHtml;
}

async function refreshNotifications() {
  try {
    if (usingSupabase) {
      const res = await fetchAdminNotesDb();
      activeAdminNotes = pruneExpiredNotes(res.notes);
    } else {
      state = loadState();
      activeAdminNotes = pruneExpiredNotes(state.adminNotes);
    }
  } catch {
    activeAdminNotes = pruneExpiredNotes(activeAdminNotes);
  }

  // Keep read list clean by removing expired IDs while preserving pinned message state
  const activeIds = new Set([PINNED_PROMOTER_NOTE_ID, ...activeAdminNotes.map((n) => n.id)]);
  const cleanedRead = getReadNoteIds().filter((id) => activeIds.has(id));
  saveReadNoteIds(cleanedRead);

  renderNotifBadge();
  const modal = document.getElementById("clientNotifModal");
  if (modal && !modal.classList.contains("hidden")) {
    renderNotifModalList(new Set());
  }
}

function openClientNotifModal() {
  const modal = document.getElementById("clientNotifModal");
  if (!modal) return;

  activeAdminNotes = pruneExpiredNotes(activeAdminNotes);
  const readSet = new Set(getReadNoteIds());
  const allIds = [PINNED_PROMOTER_NOTE_ID, ...activeAdminNotes.map((n) => n.id)];
  const unreadIds = new Set(allIds.filter((id) => !readSet.has(id)));

  renderNotifModalList(unreadIds);
  saveReadNoteIds(allIds);
  renderNotifBadge();
  modal.classList.remove("hidden");
}

function getClientEmailLocal() {
  return sessionStorage.getItem(CLIENT_SESSION_KEY) || "";
}

function setClientEmailLocal(email) {
  if (email) {
    sessionStorage.setItem(CLIENT_SESSION_KEY, email.toLowerCase());
  } else {
    sessionStorage.removeItem(CLIENT_SESSION_KEY);
  }
}

function getCurrentUser() {
  if (usingSupabase) {
    return supabaseBundle ? supabaseBundle.clientRecord : null;
  }
  const email = getClientEmailLocal();
  if (!email) return null;
  return state.users.find((u) => u.email.toLowerCase() === email) || null;
}

function getActiveConfig() {
  if (usingSupabase && supabaseBundle?.pwaConfig) {
    return supabaseBundle.pwaConfig;
  }
  return state.pwaConfig;
}

function getLangKey() {
  const select = document.getElementById("language");
  return (select && select.value) || "fr";
}

function formatDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString();
}

function hasActiveSubscription(user) {
  if (!user || user.status !== "active") return false;
  return !formatRemainingTime(user.expiresAt).expired;
}

/**
 * Switch the active section view and update sidebar navigation state.
 */
export function showPage(page) {
  document.querySelectorAll('[id^="page-"]').forEach((section) => {
    section.classList.add("hidden");
  });
  const target = document.getElementById("page-" + page);
  if (target) {
    target.classList.remove("hidden");
  }
  document.querySelectorAll(".nav button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });
}

/**
 * Populate the selected plan field and scroll to the Plans & Payment section.
 */
export function selectPlan(planKey) {
  const names = {
    first: "Premier mois — 1,250 HTG",
    annual: "Plan annuel — 10,250 HTG",
    renewal: "Renouvellement mensuel — 1,000 HTG"
  };
  const amounts = {
    first: "1,250 HTG",
    annual: "10,250 HTG",
    renewal: "1,000 HTG"
  };
  selectedPlanKey = planKey;
  const input = document.getElementById("selectedPlan");
  if (input && names[planKey]) {
    input.value = names[planKey];
  }
  const amountEl = document.getElementById("displayMoncashAmount");
  if (amountEl && amounts[planKey]) {
    amountEl.textContent = amounts[planKey];
  }
  const section = document.getElementById("manualPaymentCard") || document.getElementById("page-plans");
  if (section) {
    section.scrollIntoView({ behavior: "smooth" });
  }
}

function renderManualPaymentContact() {
  const waEl = document.getElementById("displayWhatsappNumber");
  if (waEl) waEl.textContent = PAYMENT_CONTACT.whatsappDisplay;
}

function renderGlobalNotices(cfg) {
  const globalEl = document.getElementById("globalClientNotice");
  const maintEl = document.getElementById("maintenanceNotice");

  if (globalEl) {
    const msg = (cfg.globalNotice || "").trim();
    globalEl.textContent = msg;
    globalEl.classList.toggle("hidden", !msg);
  }
  if (maintEl) {
    maintEl.classList.toggle("hidden", !cfg.maintenanceMode);
  }
}

const PLAN_CLEARED_AT_KEY = "astratrade_plan_history_cleared_v1";

function getPlanClearedMap() {
  try {
    return JSON.parse(localStorage.getItem(PLAN_CLEARED_AT_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function getUserPlanClearedAt(user) {
  if (!user) return 0;
  const map = getPlanClearedMap();
  const key = String(user.id || user.email || "guest").toLowerCase();
  return Number(map[key] || 0);
}

function setUserPlanClearedAt(user, tsMs) {
  if (!user) return;
  try {
    const map = getPlanClearedMap();
    const key = String(user.id || user.email || "guest").toLowerCase();
    map[key] = tsMs;
    localStorage.setItem(PLAN_CLEARED_AT_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
}

function renderHistory(user) {
  const tbody = document.getElementById("clientHistoryBody");
  const clearBtn = document.getElementById("clientClearPlanHistoryBtn");
  if (!tbody) return;

  const clearedAt = getUserPlanClearedAt(user);
  const visibleHistory =
    user && Array.isArray(user.history)
      ? user.history.filter((item) => {
          if (!clearedAt) return true;
          const ts = Date.parse(item.startedAt || 0) || 0;
          return ts > clearedAt;
        })
      : [];

  if (clearBtn) {
    clearBtn.classList.toggle("hidden", visibleHistory.length === 0);
  }

  if (visibleHistory.length === 0) {
    const dict = translations[getLangKey()] || translations.fr;
    tbody.innerHTML = `<tr><td colspan="6" class="metric">${dict.noPlanHistory}</td></tr>`;
    return;
  }

  const labels = {
    active: "Actif",
    pending: "En attente",
    expired: "Expiré",
    cut: "Coupé"
  };

  tbody.innerHTML = visibleHistory
    .map(
      (item) => `
      <tr>
        <td><strong>${item.planLabel}</strong></td>
        <td>${item.amountLabel}</td>
        <td>${item.method || "—"}</td>
        <td><span class="status ${item.status}">${labels[item.status] || item.status}</span></td>
        <td>${formatDate(item.startedAt)}</td>
        <td>${formatDate(item.expiresAt)}</td>
      </tr>
    `
    )
    .join("");
}

function renderDashboard(user, cfg) {
  const planStatusEl = document.getElementById("clientPlanStatus");
  const planSubEl = document.getElementById("clientPlanSub");
  const expiryValEl = document.getElementById("clientExpiryValue");
  const expirySubEl = document.getElementById("clientExpirySub");
  const signalsCountEl = document.getElementById("clientSignalsCount");
  const signalsSubEl = document.getElementById("clientSignalsSub");
  const emailValEl = document.getElementById("clientEmailValue");
  const emailSubEl = document.getElementById("clientEmailSub");

  const active = hasActiveSubscription(user);

  if (!user) {
    const dict = translations[getLangKey()] || translations.fr;
    planStatusEl.textContent = dict.inactive;
    planStatusEl.className = "value gold";
    planStatusEl.style.color = "";
    planSubEl.textContent = dict.activatePlan;
    expiryValEl.textContent = "—";
    expirySubEl.textContent = dict.afterPayment;
    signalsCountEl.textContent = "0";
    signalsSubEl.textContent = dict.premiumOnly;
    emailValEl.textContent = "—";
    emailSubEl.textContent = dict.registerEmail;
  } else {
    emailValEl.textContent = user.email;
    emailSubEl.textContent = user.name;

    if (active) {
      const rem = formatRemainingTime(user.expiresAt);
      planStatusEl.textContent = "Actif";
      planStatusEl.className = "value positive";
      planStatusEl.style.color = "";
      planSubEl.textContent = user.planLabel;
      expiryValEl.textContent = rem.text;
      expirySubEl.textContent = `Expire le ${formatDate(user.expiresAt)}`;

      const feedOk = navigator.onLine && !cfg.maintenanceMode && getMarketFeedStatus().dataReliable;
      const count = cfg.pocketOptionEnabled || cfg.forexEnabled ? 1 : 0;
      signalsCountEl.textContent = feedOk ? String(count) : "0";
      signalsSubEl.textContent = !navigator.onLine
        ? "Connexion internet requise"
        : cfg.maintenanceMode
          ? "Maintenance en cours"
          : feedOk
            ? "Flux OHLC temps réel synchronisé"
            : "Flux temps réel non synchronisé";
    } else if (user.status === "pending") {
      planStatusEl.textContent = "En attente";
      planStatusEl.className = "value gold";
      planStatusEl.style.color = "";
      planSubEl.textContent = user.planLabel;
      expiryValEl.textContent = "En attente";
      expirySubEl.textContent = "Vérification paiement en cours";
      signalsCountEl.textContent = "0";
      signalsSubEl.textContent = "En attente de validation";
    } else if (user.status === "cut") {
      planStatusEl.textContent = "Coupé";
      planStatusEl.className = "value";
      planStatusEl.style.color = "var(--red)";
      planSubEl.textContent = user.planLabel;
      expiryValEl.textContent = "Suspendu";
      expirySubEl.textContent = "Accès coupé par l’administrateur";
      signalsCountEl.textContent = "0";
      signalsSubEl.textContent = "Accès suspendu";
    } else if (user.status === "expired") {
      planStatusEl.textContent = "Expiré";
      planStatusEl.className = "value";
      planStatusEl.style.color = "var(--red)";
      planSubEl.textContent = user.planLabel;
      expiryValEl.textContent = "Expiré";
      expirySubEl.textContent = `Expiré le ${formatDate(user.expiresAt)}`;
      signalsCountEl.textContent = "0";
      signalsSubEl.textContent = "Renouvelez votre plan";
    } else {
      const dict = translations[getLangKey()] || translations.fr;
      planStatusEl.textContent = dict.inactive;
      planStatusEl.className = "value gold";
      planStatusEl.style.color = "";
      planSubEl.textContent = dict.activatePlan;
      expiryValEl.textContent = "—";
      expirySubEl.textContent = dict.afterPayment;
      signalsCountEl.textContent = "0";
      signalsSubEl.textContent = dict.premiumOnly;
    }
  }

  renderHistory(user);
}

function renderLockedSignals(label) {
  const poWrap = document.getElementById("clientPocketSignals");
  const fxWrap = document.getElementById("clientForexSignals");
  if (poWrap) {
    poWrap.innerHTML = `
      <div class="signal"><span>EUR/USD · 1 min</span><span class="status">${label}</span></div>
      <div class="signal"><span>GBP/USD · 5 min</span><span class="status">${label}</span></div>
      <div class="signal"><span>USD/JPY · 1 min</span><span class="status">${label}</span></div>
    `;
  }
  if (fxWrap) {
    fxWrap.innerHTML = `
      <div class="signal"><span>EUR/USD · BUY / SELL</span><span class="status">${label}</span></div>
      <div class="signal"><span>GBP/JPY · BUY / SELL</span><span class="status">${label}</span></div>
      <div class="signal"><span>XAU/USD · BUY / SELL</span><span class="status">${label}</span></div>
    `;
  }
}

function renderVerificationNotif(el, tf, marketFilter, pairFilter) {
  if (!el) return;
  const last = getLastVerification(tf, marketFilter, pairFilter);
  if (!last) {
    el.className = "notice";
    el.textContent = `⏳ En attente de clôture de la bougie ${tf} pour vérifier le résultat réel (WIN / LOSS / INCONCLUSIVE).`;
    return;
  }
  if (last.result === "WIN") {
    el.className = "notice verif-ok";
    el.textContent = `✔ WIN — Prédiction précédente BONNE (${last.market} · ${last.pair} · ${last.action} à ${last.time}) : Entrée ${last.entry} → Clôture ${last.exit}`;
  } else if (last.result === "INCONCLUSIVE") {
    el.className = "notice";
    el.textContent = `⚪ INCONCLUSIVE — Clôture neutre ou donnée de clôture indisponible (${last.market} · ${last.pair} · ${last.action} à ${last.time}).`;
  } else {
    el.className = "notice verif-fail";
    el.textContent = `✖ LOSS — Prédiction précédente PERDANTE (${last.market} · ${last.pair} · ${last.action} à ${last.time}) : Entrée ${last.entry} → Clôture ${last.exit}`;
  }
}

function renderSignalHistory(tf) {
  const card = document.getElementById("clientSignalHistoryCard");
  const tbody = document.getElementById("clientSignalHistoryBody");
  const statsEl = document.getElementById("clientVerifStats");
  if (!card || !tbody) return;

  const list = getSignalHistory(tf, selectedMarketFilter, selectedPairFilter);
  const perf = getPerformanceReport();
  if (!list.length && perf.overall.total === 0) {
    card.classList.add("hidden");
    return;
  }

  if (statsEl) {
    const o = perf.overall;
    const wr = o.winratePct !== null ? `${o.winratePct}% réel` : "Échantillon insuffisant";
    statsEl.textContent = `WIN ${o.wins} · LOSS ${o.losses} · INCONCL. ${o.inconclusive} (${wr} · Filtrés NO TRADE: ${perf.noTradeFiltered})`;
  }

  card.classList.remove("hidden");
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="metric">Aucun trade émis sur ${tf} (les configurations faibles sont filtrées en NO TRADE).</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((item) => {
      const badge =
        item.result === "WIN"
          ? `<span class="status active">✔ WIN</span>`
          : item.result === "LOSS"
            ? `<span class="status expired">✖ LOSS</span>`
            : item.result === "INCONCLUSIVE"
              ? `<span class="status">⚪ INCONCLUSIVE</span>`
              : `<span class="status pending">⏳ En cours</span>`;

      return `
      <tr>
        <td class="mono">${item.time}</td>
        <td>${item.market}</td>
        <td><strong>${item.pair}</strong></td>
        <td><span class="tag ${item.action === "SELL" || item.action === "PUT" ? "sell" : ""}">${item.action}</span></td>
        <td class="mono">${item.entry || "—"}</td>
        <td class="mono">${item.exit || "—"}</td>
        <td>${badge}</td>
      </tr>
    `;
    })
    .join("");
}

let lastFeedFetchAt = 0;
let lastFeedTf = "";

async function syncRealMarketFeed(tfCode, forceFetch = false) {
  const now = Date.now();
  if (!forceFetch && lastFeedTf === tfCode && now - lastFeedFetchAt < 18000 && getMarketFeedStatus().dataReliable) {
    return;
  }
  lastFeedTf = tfCode;
  lastFeedFetchAt = now;

  if (!usingSupabase) {
    setRealMarketFeed({
      dataReliable: false,
      source: "none",
      timeframe: tfCode,
      reason: "Mode démo local : aucune source de bougies OHLC réelles connectée (signaux bloqués par sécurité).",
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

async function renderSignals(user, cfg, forceRefresh = false) {
  const offlineNotice = document.getElementById("signalsOfflineNotice");
  const lockedNotice = document.getElementById("signalsLockedNotice");
  const liveBar = document.getElementById("signalsLiveBar");
  const updatedEl = document.getElementById("clientSignalsUpdated");
  const timerEl = document.getElementById("clientNextSignalTimer");
  const poTfBadge = document.getElementById("clientPoTfBadge");
  const fxTfBadge = document.getElementById("clientFxTfBadge");
  const poCard = document.getElementById("clientPocketCard");
  const fxCard = document.getElementById("clientForexCard");
  const poWrap = document.getElementById("clientPocketSignals");
  const fxWrap = document.getElementById("clientForexSignals");
  const verifEl = document.getElementById("clientLastVerifNotif");
  const histCard = document.getElementById("clientSignalHistoryCard");

  if (poTfBadge) poTfBadge.textContent = selectedSignalTf;
  if (fxTfBadge) fxTfBadge.textContent = selectedSignalTf;

  const switchBar = document.getElementById("clientMarketSwitchBar");
  const focusedPanel = document.getElementById("clientFocusedMarketPanel");

  if (!navigator.onLine) {
    if (offlineNotice) offlineNotice.classList.remove("hidden");
    if (lockedNotice) lockedNotice.classList.add("hidden");
    if (liveBar) liveBar.classList.add("hidden");
    if (switchBar) switchBar.classList.add("hidden");
    if (focusedPanel) focusedPanel.classList.add("hidden");
    if (verifEl) verifEl.classList.add("hidden");
    if (histCard) histCard.classList.add("hidden");
    renderLockedSignals("OFFLINE");
    return;
  }

  if (offlineNotice) offlineNotice.classList.add("hidden");

  if (cfg.maintenanceMode) {
    if (lockedNotice) {
      lockedNotice.classList.remove("hidden");
      lockedNotice.textContent = "Maintenance en cours décidée par l’administrateur.";
    }
    if (liveBar) liveBar.classList.add("hidden");
    if (switchBar) switchBar.classList.add("hidden");
    if (focusedPanel) focusedPanel.classList.add("hidden");
    if (verifEl) verifEl.classList.add("hidden");
    if (histCard) histCard.classList.add("hidden");
    renderLockedSignals("MAINTENANCE");
    return;
  }

  if (!hasActiveSubscription(user)) {
    if (lockedNotice) {
      lockedNotice.classList.remove("hidden");
      const dict = translations[getLangKey()] || translations.fr;
      lockedNotice.textContent =
        user && user.status === "cut"
          ? "Votre accès a été suspendu par l’administrateur."
          : dict.lockedNotice;
    }
    if (liveBar) liveBar.classList.add("hidden");
    if (switchBar) switchBar.classList.add("hidden");
    if (focusedPanel) focusedPanel.classList.add("hidden");
    if (verifEl) verifEl.classList.add("hidden");
    if (histCard) histCard.classList.add("hidden");
    renderLockedSignals("LOCKED");
    return;
  }

  const win = getCandleWindowInfo(selectedSignalTf);
  const timing = getPredictionTimingInfo();
  const isNewCandle = lastClientCandleMs !== null && lastClientCandleMs !== win.candleStartMs;
  const isNewMinute = lastClientMinuteBucket !== null && lastClientMinuteBucket !== timing.cycleStartMs;
  if (forceRefresh || isNewCandle || isNewMinute || lastFeedTf !== selectedSignalTf) {
    await syncRealMarketFeed(selectedSignalTf, forceRefresh || isNewCandle || isNewMinute);
  }

  const resolvedPair = resolveActivePair(focusedClientPair || selectedPairFilter);
  focusedClientPair = resolvedPair;
  selectedPairFilter = resolvedPair;

  const data = generateAutonomousSignals(cfg, selectedSignalTf, forceRefresh || isNewMinute, {
    selectivityMode: clientSelectivityMode,
    marketFilter: selectedMarketFilter,
    pairFilter: resolvedPair
  });

  if (!data) {
    if (offlineNotice) offlineNotice.classList.remove("hidden");
    if (liveBar) liveBar.classList.add("hidden");
    if (switchBar) switchBar.classList.add("hidden");
    if (focusedPanel) focusedPanel.classList.add("hidden");
    if (verifEl) verifEl.classList.add("hidden");
    if (histCard) histCard.classList.add("hidden");
    renderLockedSignals("OFFLINE");
    return;
  }

  lastClientCandleMs = data.candleStartMs;
  lastClientMinuteBucket = data.minuteBucket || timing.cycleStartMs;
  if ((isNewCandle || isNewMinute) && signalAlertEnabled && [...data.pocketOption, ...data.forex].some((s) => s.isTrade)) {
    playSignalChime();
  }

  if (lockedNotice) {
    if ((!data.dataReliable || !data.marketOpen) && data.feedReason) {
      lockedNotice.textContent = `⚠ ${data.feedReason}`;
      lockedNotice.classList.remove("hidden");
    } else {
      lockedNotice.classList.add("hidden");
    }
  }
  if (liveBar) liveBar.classList.remove("hidden");
  if (switchBar) switchBar.classList.remove("hidden");
  if (timerEl) timerEl.textContent = `Nouvelle (1m) : ${timing.nextPredictionText} · ${win.tf} : ${win.remainingText}`;
  if (updatedEl) updatedEl.textContent = `🕒 ${data.emittedTime || data.candleLabel} · ${data.engine}`;

  focusedClientPair = renderFocusedMarketView({
    panelEl: focusedPanel,
    gridEl: document.getElementById("clientSignalsGrid"),
    switchBarEl: switchBar,
    marketSelectEl: document.getElementById("clientMarketFilter"),
    pairSelectEl: document.getElementById("clientPairFilter"),
    titleEl: document.getElementById("clientFocusedTitle"),
    pairsEl: document.getElementById("clientFocusedPairs"),
    chartEl: document.getElementById("clientFocusedChart"),
    predictionEl: document.getElementById("clientFocusedPrediction"),
    priceEl: document.getElementById("clientFocusedPrice"),
    deltaEl: document.getElementById("clientFocusedDelta"),
    tagEl: document.getElementById("clientFocusedTag"),
    telemetryEl: document.getElementById("clientFocusedTelemetry"),
    marketFilter: selectedMarketFilter,
    activePair: focusedClientPair,
    tfCode: win.tf,
    signalsData: data,
    attrName: "data-client-market"
  });

  const showPo = selectedMarketFilter === "all" || selectedMarketFilter === "pocket_option";
  const showFx = selectedMarketFilter === "all" || selectedMarketFilter === "forex";
  if (poCard) poCard.classList.toggle("hidden", !showPo);
  if (fxCard) fxCard.classList.toggle("hidden", !showFx);

  const filterPair = (items) =>
    selectedPairFilter === "all"
      ? items
      : items.filter((s) => (s.pair || s.symbol) === selectedPairFilter);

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
      poWrap.innerHTML = `<div class="notice">Flux Pocket Option temporairement coupé par l’administrateur.</div>`;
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
      fxWrap.innerHTML = `<div class="notice">Flux Forex temporairement coupé par l’administrateur.</div>`;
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

  syncClientPredictionCountdowns();

  renderVerificationNotif(verifEl, selectedSignalTf, selectedMarketFilter, selectedPairFilter);
  renderSignalHistory(selectedSignalTf);
}

function renderAccountUI(user) {
  const loginBtn = document.getElementById("loginBtn");
  const signOutBtn = document.getElementById("accountSignOutBtn");
  const nameInput = document.getElementById("accountName");
  const emailInput = document.getElementById("accountEmail");
  const payEmailInput = document.getElementById("paymentEmail");
  const demoWrap = document.getElementById("demoAccountsWrap");

  if (demoWrap) {
    demoWrap.classList.toggle("hidden", usingSupabase);
  }
  if (loginBtn) {
    const dict = translations[getLangKey()] || translations.fr;
    loginBtn.textContent = user ? user.name : dict.signInBtn;
  }
  if (signOutBtn) {
    signOutBtn.classList.toggle("hidden", !user);
  }
  if (user) {
    if (nameInput && document.activeElement !== nameInput) nameInput.value = user.name;
    if (emailInput && document.activeElement !== emailInput) emailInput.value = user.email;
    if (payEmailInput && !payEmailInput.value) payEmailInput.value = user.email;
    const promoEl = document.getElementById("accountPromoCode");
    if (promoEl && document.activeElement !== promoEl) promoEl.value = "";
    setPromoStatus("");
  } else {
    const passInput = document.getElementById("accountPassword");
    const promoEl = document.getElementById("accountPromoCode");
    if (nameInput && document.activeElement !== nameInput) nameInput.value = "";
    if (emailInput && document.activeElement !== emailInput) emailInput.value = "";
    if (passInput && document.activeElement !== passInput) passInput.value = "";
    if (promoEl && document.activeElement !== promoEl) promoEl.value = "";
  }
}

async function refreshDataAndRender(refreshSignals = true) {
  if (usingSupabase) {
    if (authUser) {
      supabaseBundle = await fetchClientBundle(authUser);
    } else {
      const cfg = await fetchPwaConfigDb();
      supabaseBundle = cfg ? { clientRecord: null, pwaConfig: cfg } : null;
    }
  } else {
    state = loadState();
  }

  const user = getCurrentUser();
  const cfg = getActiveConfig();
  renderGlobalNotices(cfg);
  renderDashboard(user, cfg);
  renderAccountUI(user);
  if (refreshSignals) {
    await renderSignals(user, cfg);
  }
}

function syncClientPredictionCountdowns() {
  const timing = getPredictionTimingInfo();
  document.querySelectorAll("#page-signals [data-entry-countdown]").forEach((el) => {
    el.classList.toggle("open", timing.inEntryWindow);
    el.classList.toggle("closed", !timing.inEntryWindow);
    el.textContent = timing.inEntryWindow
      ? `⏱ Démarrez : ${timing.entryTimerText}`
      : `⏸ Fenêtre 30s terminée · ${timing.nextPredictionText}`;
  });
  document.querySelectorAll("#page-signals [data-next-pred-countdown]").forEach((el) => {
    el.textContent = `🔄 Nouvelle (1m) : ${timing.nextPredictionText}`;
  });
}

function startLoops() {
  if (countdownTimerId) clearInterval(countdownTimerId);
  if (signalsTimerId) clearInterval(signalsTimerId);
  if (notesTimerId) clearInterval(notesTimerId);

  notesTimerId = window.setInterval(() => {
    refreshNotifications();
  }, 30000);

  // 1-second loop: updates plan expiry countdown + 30s start timer + automatic 1-min rollover prediction
  countdownTimerId = window.setInterval(() => {
    const user = getCurrentUser();
    if (!user || user.status !== "active") return;

    const rem = formatRemainingTime(user.expiresAt);
    const expiryValEl = document.getElementById("clientExpiryValue");
    if (expiryValEl) {
      expiryValEl.textContent = rem.text;
    }
    if (rem.expired) {
      refreshDataAndRender(true);
      return;
    }

    if (navigator.onLine) {
      const win = getCandleWindowInfo(selectedSignalTf);
      const timing = getPredictionTimingInfo();
      const timerEl = document.getElementById("clientNextSignalTimer");
      if (timerEl) {
        timerEl.textContent = `Nouvelle (1m) : ${timing.nextPredictionText} · ${win.tf} : ${win.remainingText}`;
      }
      syncClientPredictionCountdowns();

      const candleChanged = lastClientCandleMs !== null && win.candleStartMs !== lastClientCandleMs;
      const minuteChanged = lastClientMinuteBucket !== null && timing.cycleStartMs !== lastClientMinuteBucket;
      const periodicLiveSync = timing.elapsedSec === 4 && lastClientMinuteBucket !== null;
      if ((candleChanged || minuteChanged || periodicLiveSync) && !isClientSignalsRefreshing) {
        isClientSignalsRefreshing = true;
        renderSignals(user, getActiveConfig(), true).finally(() => {
          isClientSignalsRefreshing = false;
        });
      } else if (
        timing.elapsedSec > 4 &&
        timing.elapsedSec % 5 === 0 &&
        !isClientSignalsRefreshing &&
        lastClientMinuteBucket !== null
      ) {
        isClientSignalsRefreshing = true;
        syncRealMarketFeed(selectedSignalTf, true)
          .then(() => {
            if (focusedClientPair) {
              renderRealChartInto(document.getElementById("clientFocusedChart"), focusedClientPair, selectedSignalTf, {
                priceEl: document.getElementById("clientFocusedPrice"),
                deltaEl: document.getElementById("clientFocusedDelta"),
                tagEl: document.getElementById("clientFocusedTag")
              });
            }
          })
          .finally(() => {
            isClientSignalsRefreshing = false;
          });
      }
    }
  }, 1000);
}

function showAccountMessage(msg) {
  const feedback = document.getElementById("accountFeedback");
  if (!feedback) return;
  feedback.textContent = msg;
  feedback.classList.remove("hidden");
}

function setPromoStatus(text, isError = false) {
  const el = document.getElementById("accountPromoStatus");
  if (!el) return;
  if (!text) {
    el.textContent = "";
    el.classList.add("hidden");
    el.style.color = "";
    return;
  }
  el.textContent = text;
  el.style.color = isError ? "var(--red)" : "var(--green)";
  el.classList.remove("hidden");
}

async function verifyOptionalPromoCode(rawCode) {
  const clean = String(rawCode || "").trim().toUpperCase();
  if (!clean) {
    setPromoStatus("");
    return { ok: true, promoCode: "", promoter: null };
  }

  if (usingSupabase) {
    const res = await validatePromoCodeDb(clean);
    if (!res.valid) {
      setPromoStatus("✖ Code promo inexistant ou inactif.", true);
      return { ok: false, promoCode: "", promoter: null };
    }
    setPromoStatus(`✓ Code promo valide : ${res.promoCode}`, false);
    return { ok: true, promoCode: res.promoCode, promoter: null };
  }

  state = loadState();
  const match = (state.promoters || []).find(
    (p) => p.isActive !== false && String(p.promoCode || "").toUpperCase() === clean
  );
  if (!match) {
    setPromoStatus("✖ Code promo inexistant ou inactif.", true);
    return { ok: false, promoCode: "", promoter: null };
  }
  setPromoStatus(`✓ Code promo valide : ${match.promoCode} (${match.name})`, false);
  return { ok: true, promoCode: match.promoCode, promoter: match };
}

// Event bindings
document.getElementById("language").addEventListener("change", (event) => {
  setLang(event.target.value);
  updateNetworkStatus();
  const user = getCurrentUser();
  const cfg = getActiveConfig();
  renderDashboard(user, cfg);
  renderSignals(user, cfg);
});

document.querySelectorAll(".nav button").forEach((btn) => {
  btn.addEventListener("click", () => showPage(btn.dataset.page));
});

document.getElementById("loginBtn").addEventListener("click", () => {
  showPage("account");
});

const clientNotifBtn = document.getElementById("clientNotifBtn");
const clientNotifModal = document.getElementById("clientNotifModal");
const clientNotifCloseBtn = document.getElementById("clientNotifCloseBtn");
if (clientNotifBtn && clientNotifModal) {
  clientNotifBtn.addEventListener("click", () => {
    refreshNotifications().then(openClientNotifModal);
  });
  clientNotifModal.addEventListener("click", (event) => {
    if (event.target === clientNotifModal) clientNotifModal.classList.add("hidden");
  });
  if (clientNotifCloseBtn) {
    clientNotifCloseBtn.addEventListener("click", () => clientNotifModal.classList.add("hidden"));
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !clientNotifModal.classList.contains("hidden")) {
      clientNotifModal.classList.add("hidden");
    }
  });
}

document.getElementById("clientRefreshSignalsBtn").addEventListener("click", () => {
  renderSignals(getCurrentUser(), getActiveConfig(), true);
});

const clearPlanHistBtn = document.getElementById("clientClearPlanHistoryBtn");
if (clearPlanHistBtn) {
  clearPlanHistBtn.addEventListener("click", () => {
    const user = getCurrentUser();
    if (!user) return;
    if (!window.confirm("Effacer l’historique affiché de vos plans ? (Votre abonnement actif reste conservé.)")) return;
    setUserPlanClearedAt(user, Date.now());
    if (!usingSupabase) {
      const localUser = state.users.find((u) => u.email.toLowerCase() === String(user.email || "").toLowerCase());
      if (localUser) {
        localUser.history = [];
        saveState(state);
      }
    }
    renderHistory(getCurrentUser());
  });
}

const clearSignalHistBtn = document.getElementById("clientClearSignalHistoryBtn");
if (clearSignalHistBtn) {
  clearSignalHistBtn.addEventListener("click", () => {
    if (!window.confirm("Effacer tout l’historique des prédictions et statistiques affichées ?")) return;
    clearClientPredictionHistory();
    renderVerificationNotif(
      document.getElementById("clientLastVerifNotif"),
      selectedSignalTf,
      selectedMarketFilter,
      selectedPairFilter
    );
    renderSignalHistory(selectedSignalTf);
  });
}

const clientTfSelect = document.getElementById("clientTfSelect");
if (clientTfSelect) {
  clientTfSelect.addEventListener("change", (event) => {
    selectedSignalTf = event.target.value;
    lastClientCandleMs = null;
    renderSignals(getCurrentUser(), getActiveConfig(), false);
  });
}

const clientMarketFilterEl = document.getElementById("clientMarketFilter");
if (clientMarketFilterEl) {
  clientMarketFilterEl.addEventListener("change", (event) => {
    selectedMarketFilter = event.target.value;
    renderSignals(getCurrentUser(), getActiveConfig(), false);
  });
}

const clientSwitchBarEl = document.getElementById("clientMarketSwitchBar");
if (clientSwitchBarEl) {
  clientSwitchBarEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-client-market]");
    if (!btn) return;
    selectedMarketFilter = btn.dataset.clientMarket;
    renderSignals(getCurrentUser(), getActiveConfig(), false);
  });
}

const clientFocusedPairsEl = document.getElementById("clientFocusedPairs");
if (clientFocusedPairsEl) {
  clientFocusedPairsEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-focused-pair]");
    if (!btn) return;
    focusedClientPair = btn.dataset.focusedPair;
    selectedPairFilter = focusedClientPair;
    renderSignals(getCurrentUser(), getActiveConfig(), false);
  });
}

const clientPrecisionBtn = document.getElementById("clientPrecisionToggle");
if (clientPrecisionBtn) {
  clientPrecisionBtn.addEventListener("click", () => {
    clientSelectivityMode =
      clientSelectivityMode === "permissive20"
        ? "active50"
        : clientSelectivityMode === "active50"
          ? "strict"
          : "permissive20";
    clientPrecisionBtn.textContent =
      clientSelectivityMode === "strict"
        ? "🎯 Strict : ON"
        : clientSelectivityMode === "active50"
          ? "⚡ Seuil >50%"
          : "⚡ Seuil ≥20%";
    clientPrecisionBtn.classList.toggle("active", clientSelectivityMode === "strict");
    renderSignals(getCurrentUser(), getActiveConfig(), true);
  });
}

const clientPairFilterEl = document.getElementById("clientPairFilter");
if (clientPairFilterEl) {
  clientPairFilterEl.addEventListener("change", (event) => {
    selectedPairFilter = event.target.value;
    focusedClientPair = selectedPairFilter;
    renderSignals(getCurrentUser(), getActiveConfig(), false);
  });
}

const alertToggleBtn = document.getElementById("clientAlertToggleBtn");
if (alertToggleBtn) {
  alertToggleBtn.addEventListener("click", () => {
    signalAlertEnabled = !signalAlertEnabled;
    alertToggleBtn.textContent = signalAlertEnabled ? "🔔 Alerte : ON" : "🔕 Alerte : OFF";
    if (signalAlertEnabled) {
      playSignalChime();
    }
  });
}

const promoInputEl = document.getElementById("accountPromoCode");
const promoCheckBtn = document.getElementById("accountPromoCheckBtn");
if (promoCheckBtn && promoInputEl) {
  promoCheckBtn.addEventListener("click", async () => {
    try {
      const clean = promoInputEl.value.trim().toUpperCase();
      promoInputEl.value = clean;
      if (!clean) {
        setPromoStatus("Entrez un code promo ou laissez vide (optionnel).", true);
        return;
      }
      await verifyOptionalPromoCode(clean);
    } catch (err) {
      setPromoStatus(`✖ ${err.message}`, true);
    }
  });
  promoInputEl.addEventListener("input", () => {
    if (!promoInputEl.value.trim()) setPromoStatus("");
  });
}

document.getElementById("accountAuthForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = document.getElementById("accountName").value.trim() || "Client";
  const email = document.getElementById("accountEmail").value.trim().toLowerCase();
  const password = document.getElementById("accountPassword").value;
  const promoRaw = promoInputEl ? promoInputEl.value.trim().toUpperCase() : "";

  if (!email || !email.includes("@")) {
    showAccountMessage("Veuillez saisir une adresse e-mail valide.");
    return;
  }

  if (usingSupabase) {
    if (!password) {
      showAccountMessage("Veuillez saisir votre mot de passe.");
      return;
    }
    try {
      const { user, isAdmin } = await signInWithPassword(email, password);
      if (isAdmin) {
        window.location.replace("./admin.html");
        return;
      }
      authUser = user;
      if (unsubscribeRealtime) unsubscribeRealtime();
      unsubscribeRealtime = await subscribeClientRealtime(authUser.id, () => refreshDataAndRender(true));
      await refreshDataAndRender(true);
      showAccountMessage(`Connecté en tant que ${user.email}.`);
      if (returnToPlansAfterAuth) {
        returnToPlansAfterAuth = false;
        showPage("plans");
      } else {
        showPage("client");
      }
    } catch (err) {
      showAccountMessage(`Erreur de connexion : ${err.message}`);
    }
    return;
  }

  let user = state.users.find((u) => u.email.toLowerCase() === email);
  if (!user) {
    let appliedPromo = null;
    if (promoRaw) {
      const check = await verifyOptionalPromoCode(promoRaw);
      if (!check.ok) {
        showAccountMessage("Code promo invalide ou inexistant. Laissez le champ vide ou entrez un code valide.");
        return;
      }
      appliedPromo = check;
    }
    user = {
      id: "usr-" + Date.now(),
      name,
      email,
      planKey: null,
      planLabel: "Aucun plan",
      status: "inactive",
      startedAt: null,
      expiresAt: null,
      amountLabel: "—",
      method: "—",
      promoCode: appliedPromo ? appliedPromo.promoCode : "",
      history: []
    };
    state.users.push(user);
    if (appliedPromo && appliedPromo.promoter) {
      if (!Array.isArray(state.promoRedemptions)) state.promoRedemptions = [];
      state.promoRedemptions.unshift({
        id: "red-" + Date.now(),
        promoterId: appliedPromo.promoter.id,
        promoCode: appliedPromo.promoCode,
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        createdAt: new Date().toISOString()
      });
    }
    saveState(state);
  }
  setClientEmailLocal(email);
  showAccountMessage(`Connecté en mode démo : ${user.name} (${user.email}).`);
  await refreshDataAndRender(true);
  showPage("client");
});

document.getElementById("accountRegisterBtn").addEventListener("click", async () => {
  const name = document.getElementById("accountName").value.trim();
  const email = document.getElementById("accountEmail").value.trim().toLowerCase();
  const password = document.getElementById("accountPassword").value;
  const promoRaw = promoInputEl ? promoInputEl.value.trim().toUpperCase() : "";

  if (!email || !email.includes("@")) {
    showAccountMessage("Veuillez saisir une adresse e-mail valide.");
    return;
  }
  if (!password || password.length < 6) {
    showAccountMessage("Le mot de passe doit contenir au moins 6 caractères.");
    return;
  }

  let verifiedPromoCode = "";
  if (promoRaw) {
    if (promoInputEl) promoInputEl.value = promoRaw;
    try {
      const check = await verifyOptionalPromoCode(promoRaw);
      if (!check.ok) {
        showAccountMessage("Code promo invalide ou inexistant. Laissez le champ vide ou saisissez un code valide.");
        return;
      }
      verifiedPromoCode = check.promoCode;
    } catch (err) {
      showAccountMessage(`Erreur vérification code promo : ${err.message}`);
      return;
    }
  } else {
    setPromoStatus("");
  }

  if (usingSupabase) {
    try {
      const res = await signUpWithEmail(name, email, password, verifiedPromoCode);
      if (res.needsEmailConfirm) {
        showAccountMessage(
          verifiedPromoCode
            ? `Compte créé avec le code promo ${verifiedPromoCode} ! Vérifiez votre boîte e-mail pour confirmer votre inscription.`
            : "Compte créé ! Vérifiez votre boîte e-mail pour confirmer votre inscription, puis connectez-vous."
        );
        return;
      }
      authUser = res.user;
      if (unsubscribeRealtime) unsubscribeRealtime();
      unsubscribeRealtime = await subscribeClientRealtime(authUser.id, () => refreshDataAndRender(true));
      await refreshDataAndRender(true);
      showAccountMessage(
        verifiedPromoCode
          ? `Compte créé et connecté (${email}) · Code promo ${verifiedPromoCode} validé.`
          : `Compte créé et connecté : ${email}.`
      );
      if (returnToPlansAfterAuth) {
        returnToPlansAfterAuth = false;
        showPage("plans");
      } else {
        showPage("client");
      }
    } catch (err) {
      showAccountMessage(`Erreur d’inscription : ${err.message}`);
    }
    return;
  }

  const existingLocal = state.users.find((u) => u.email.toLowerCase() === email);
  if (existingLocal) {
    showAccountMessage("Un compte démo existe déjà avec cet e-mail. Cliquez sur « Se connecter ».");
    return;
  }
  document.getElementById("accountAuthForm").requestSubmit();
});

document.getElementById("accountSignOutBtn").addEventListener("click", async () => {
  if (usingSupabase) {
    if (unsubscribeRealtime) {
      unsubscribeRealtime();
      unsubscribeRealtime = null;
    }
    await signOutUser();
    authUser = null;
    supabaseBundle = null;
  } else {
    setClientEmailLocal("");
  }
  const feedback = document.getElementById("accountFeedback");
  if (feedback) feedback.classList.add("hidden");
  await refreshDataAndRender(true);
});

document.querySelectorAll("[data-demo-client]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const email = btn.dataset.demoClient;
    setClientEmailLocal(email);
    showAccountMessage(`Session client démo ouverte : ${email}`);
    await refreshDataAndRender(true);
  });
});

const whatsappProofBtn = document.getElementById("whatsappProofBtn");
if (whatsappProofBtn) {
  whatsappProofBtn.addEventListener("click", () => {
    const emailInput = document.getElementById("paymentEmail");
    const digits = String(PAYMENT_CONTACT.whatsappLinkNumber || "50948325556").replace(/[^\d]/g, "");
    const plan = selectedPlanKey && PLANS[selectedPlanKey] ? PLANS[selectedPlanKey] : null;
    const clientEmail = (emailInput && emailInput.value.trim()) || (authUser && authUser.email) || getClientEmailLocal() || "Non précisé";
    const msg =
      `Bonjour ASTRATRADE AI,\nJe souhaite valider ma demande d’abonnement :\n` +
      `Compte e-mail : ${clientEmail}\n` +
      `Plan : ${plan ? `${plan.label} (${plan.htg.toLocaleString("en-US")} HTG)` : "À préciser"}`;

    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
  });
}

const submitManualBtn = document.getElementById("submitManualPaymentBtn");
if (submitManualBtn) submitManualBtn.addEventListener("click", async () => {
  const emailInput = document.getElementById("paymentEmail");
  const method = "MonCash";
  const feedback = document.getElementById("paymentFeedback");

  if (!selectedPlanKey || !PLANS[selectedPlanKey]) {
    if (feedback) {
      feedback.textContent = "Veuillez d’abord cliquer sur « Choisir » sur l’un des 3 plans ci-dessus.";
      feedback.classList.remove("hidden");
      feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  if (usingSupabase) {
    if (!authUser) {
      returnToPlansAfterAuth = true;
      if (feedback) {
        feedback.textContent = "Veuillez d’abord vous connecter ou créer un compte dans « Mon compte » avant d’enregistrer votre demande.";
        feedback.classList.remove("hidden");
      }
      showAccountMessage("Connectez-vous (ou créez un compte) pour enregistrer votre demande de plan, puis validez sur la page Plans.");
      showPage("account");
      return;
    }
    try {
      const res = await submitClientPaymentDb(authUser.id, selectedPlanKey, "", authUser.email, authUser.user_metadata?.full_name);
      feedback.textContent = `Demande enregistrée en attente (${res.plan.label} · ${res.amountLabel}). Contactez-nous sur WhatsApp (${PAYMENT_CONTACT.whatsappDisplay}) pour que nous puissions valider votre demande.`;
      feedback.classList.remove("hidden");
      feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
      await refreshDataAndRender(true);
    } catch (err) {
      feedback.textContent = `Erreur lors de l’enregistrement : ${err.message}`;
      feedback.classList.remove("hidden");
      feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  const email = (emailInput.value.trim() || getClientEmailLocal()).toLowerCase();
  if (!email || !email.includes("@")) {
    feedback.textContent = "Veuillez indiquer votre adresse e-mail avant de continuer.";
    feedback.classList.remove("hidden");
    return;
  }

  const plan = PLANS[selectedPlanKey];
  const amountLabel = `${plan.htg.toLocaleString("en-US")} HTG`;
  const nowIso = new Date().toISOString();

  let user = state.users.find((u) => u.email.toLowerCase() === email);
  if (!user) {
    user = {
      id: "usr-" + Date.now(),
      name: email.split("@")[0],
      email,
      planKey: plan.key,
      planLabel: plan.label,
      status: "pending",
      startedAt: null,
      expiresAt: null,
      amountLabel,
      method,
      history: []
    };
    state.users.push(user);
  } else {
    user.planKey = plan.key;
    user.planLabel = plan.label;
    user.status = "pending";
    user.amountLabel = amountLabel;
    user.method = method;
  }

  user.history.unshift({
    id: "hist-" + Date.now(),
    planLabel: plan.label,
    amountLabel,
    method,
    status: "pending",
    startedAt: nowIso,
    expiresAt: null
  });

  state.payments.unshift({
    id: "pay-" + Date.now(),
    userId: user.id,
    userEmail: user.email,
    method: "MonCash",
    amountLabel,
    htgValue: plan.htg,
    status: "pending",
    createdAt: nowIso
  });

  saveState(state);
  setClientEmailLocal(email);

  feedback.textContent = `Demande enregistrée en attente (${plan.label} · ${amountLabel} via ${method}). Le plan sera activé uniquement après vérification serveur/administrateur.`;
  feedback.classList.remove("hidden");
  await refreshDataAndRender(true);
});

window.addEventListener("online", () => {
  renderMarketWatch();
  refreshDataAndRender(true);
});
window.addEventListener("offline", () => {
  renderMarketWatch();
  refreshDataAndRender(true);
});
if (!usingSupabase) {
  subscribeState((nextState) => {
    state = nextState;
    refreshNotifications();
    refreshDataAndRender(true);
  });
}

// Support PWA manifest shortcut deep-links (?page=signals, ?page=plans, etc.)
const initialPage = new URLSearchParams(window.location.search).get("page");
if (initialPage && document.getElementById("page-" + initialPage)) {
  showPage(initialPage);
}

// Preserve compatibility with inline onclick handlers in index.html
window.showPage = showPage;
window.selectPlan = selectPlan;

async function bootstrap() {
  initSavedLang();
  initPWA();
  renderNotifBadge();
  initMarketWatch((tf) => {
    const mapped = tf === "1m" ? "M1" : tf === "5m" ? "M5" : tf === "15m" ? "M15" : "M1";
    syncRealMarketFeed(mapped, true);
  });
  renderManualPaymentContact();
  if (usingSupabase) {
    const ctx = await getAuthContext();
    if (ctx.user && ctx.isAdmin) {
      window.location.replace("./admin.html");
      return;
    }
    authUser = ctx.user;
    if (authUser) {
      const remoteLogs = await fetchSignalLogsDb();
      mergeRemoteSignalLogs(remoteLogs);
      unsubscribeRealtime = await subscribeClientRealtime(authUser.id, () => {
        refreshNotifications();
        refreshDataAndRender(true);
      });
    } else {
      unsubscribePublicNotes = await subscribePublicNotesRealtime(() => refreshNotifications());
    }
  }
  await Promise.all([refreshDataAndRender(true), refreshNotifications()]);
  startLoops();
}

bootstrap();
