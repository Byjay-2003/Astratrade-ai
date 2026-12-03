import { APP_CONFIG, PAYMENT_CONTACT, isSupabaseConfigured } from "./config.js";

const PLAN_META = {
  first: { key: "first", label: "Première souscription", durationDays: 30, htg: 1250 },
  renewal: { key: "renewal", label: "Renouvellement mensuel", durationDays: 30, htg: 1000 },
  annual: { key: "annual", label: "Abonnement 3 mois", durationDays: 90, htg: 2500 },
  special: { key: "special", label: "Achat (OFFRE SPÉCIALE)", durationDays: null, htg: null, negotiated: true, unlimited: true }
};

let clientInstance = null;

function normalizeSupabaseUrl(raw) {
  return String(raw || "")
    .trim()
    .replace(/\/rest\/v1\/?$/i, "")
    .replace(/\/+$/, "");
}

async function loadSupabaseCreateClient() {
  try {
    const mod = await import("./supabase-sdk.mjs");
    if (mod && typeof mod.createClient === "function") return mod.createClient;
  } catch (_) { }
  const mod = await import("https://esm.sh/@supabase/supabase-js@2");
  return mod.createClient;
}

function isNetworkFetchError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("failed to fetch") || msg.includes("load failed") || msg.includes("networkerror") || msg.includes("network request failed");
}

function friendlyAuthError(err, fallback) {
  const raw = String(err?.message || err || "").trim();
  const low = raw.toLowerCase();
  if (isNetworkFetchError(err)) {
    return new Error("Impossible de joindre le serveur d’inscription (réseau/pare-feu). Vérifiez votre connexion Internet puis réessayez.");
  }
  if (low.includes("already registered") || low.includes("already exists")) {
    return new Error("Un compte existe déjà avec cette adresse e-mail. Essayez de vous connecter.");
  }
  if (low.includes("rate limit") || low.includes("too many requests")) {
    return new Error("Trop de tentatives en peu de temps. Patientez une minute puis réessayez.");
  }
  if (low.includes("invalid login credentials")) {
    return new Error("E-mail ou mot de passe incorrect.");
  }
  if (low.includes("email not confirmed")) {
    return new Error("Veuillez confirmer votre adresse e-mail avant de vous connecter.");
  }
  return new Error(raw || fallback || "Opération impossible.");
}

/**
 * Lazily initialize the browser Supabase client only when public keys are configured.
 */
export async function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  if (clientInstance) return clientInstance;

  const baseUrl = normalizeSupabaseUrl(APP_CONFIG.SUPABASE_URL);
  const createClient = await loadSupabaseCreateClient();
  clientInstance = createClient(baseUrl, APP_CONFIG.SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      lock: async (_name, _acquireTimeout, fn) => await fn()
    }
  });
  return clientInstance;
}

/**
 * Verify current session with Supabase Auth and inspect server-assigned app_metadata.role.
 */
export async function getAuthContext() {
  const sb = await getSupabaseClient();
  if (!sb) {
    return { configured: false, user: null, isAdmin: false };
  }

  const { data: sessionData } = await sb.auth.getSession();
  const sessionUser = sessionData?.session?.user || null;
  if (!sessionData?.session || !sessionUser) {
    return { configured: true, user: null, isAdmin: false };
  }

  try {
    const { data, error } = await sb.auth.getUser();
    if (!error && data?.user) {
      return {
        configured: true,
        user: data.user,
        isAdmin: data.user.app_metadata?.role === "admin"
      };
    }
    const status = Number(error?.status) || 0;
    if (status === 401 || status === 403) {
      return { configured: true, user: null, isAdmin: false };
    }
  } catch (_) { }

  // Fallback to locally stored valid session user on transient network errors
  return {
    configured: true,
    user: sessionUser,
    isAdmin: sessionUser.app_metadata?.role === "admin"
  };
}

export async function signInWithPassword(email, password) {
  const sb = await getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré");
  const cleanEmail = String(email || "").trim().toLowerCase();
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
      if (error) {
        if (attempt === 0 && isNetworkFetchError(error)) {
          lastErr = error;
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw friendlyAuthError(error, "E-mail ou mot de passe incorrect.");
      }
      const user = data.user || data.session?.user || null;
      return {
        user,
        session: data.session || null,
        isAdmin: user?.app_metadata?.role === "admin"
      };
    } catch (err) {
      if (attempt === 0 && isNetworkFetchError(err)) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw friendlyAuthError(err, "E-mail ou mot de passe incorrect.");
    }
  }
  throw friendlyAuthError(lastErr, "Connexion impossible.");
}

export async function signUpWithEmail(fullName, email, password, promoCode = "") {
  const sb = await getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré");
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanPromo = String(promoCode || "").trim().toUpperCase();
  const metadata = {
    full_name: fullName || cleanEmail.split("@")[0]
  };
  if (cleanPromo) {
    metadata.promo_code = cleanPromo;
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await sb.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: APP_CONFIG.PUBLIC_URL,
          data: metadata
        }
      });
      if (error) {
        if (attempt === 0 && isNetworkFetchError(error)) {
          lastErr = error;
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw friendlyAuthError(error, "Impossible de créer le compte.");
      }
      return {
        user: data.user,
        session: data.session,
        needsEmailConfirm: Boolean(data.user && !data.session)
      };
    } catch (err) {
      if (attempt === 0 && isNetworkFetchError(err)) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw friendlyAuthError(err, "Impossible de créer le compte.");
    }
  }
  throw friendlyAuthError(lastErr, "Impossible de créer le compte.");
}

export async function signOutUser() {
  const sb = await getSupabaseClient();
  if (!sb) return;
  await sb.auth.signOut();
}

const REVENUE_RESET_FALLBACK_KEY = "astratrade_revenue_reset_v1";

function getLocalRevenueResetFallback() {
  try {
    return localStorage.getItem(REVENUE_RESET_FALLBACK_KEY) || null;
  } catch {
    return null;
  }
}

export async function fetchPwaConfigDb() {
  const sb = await getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb
    .from("pwa_config")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) return null;
  return {
    maintenanceMode: Boolean(data.maintenance_mode),
    pocketOptionEnabled: Boolean(data.pocket_option_enabled),
    forexEnabled: Boolean(data.forex_enabled),
    globalNotice: data.global_notice || "",
    whatsappNumber: String(data.whatsapp_number || PAYMENT_CONTACT.whatsappDisplay || "+50948325556").trim(),
    supportPhone: String(data.support_phone || PAYMENT_CONTACT.whatsappDisplay || "+50948325556").trim(),
    swVersion: data.sw_version || "system-pro-shell-v40",
    revenueResetAt: data.revenue_reset_at || getLocalRevenueResetFallback(),
    updatedAt: data.updated_at
  };
}

export async function fetchPlansDb() {
  const sb = await getSupabaseClient();
  const defaults = {
    first: { ...PLAN_META.first },
    renewal: { ...PLAN_META.renewal },
    annual: { ...PLAN_META.annual },
    special: { ...PLAN_META.special }
  };
  if (!sb) return defaults;
  const { data, error } = await sb.from("plans").select("key, label, duration_days, price_htg, is_active");
  if (error || !Array.isArray(data)) return defaults;
  data.forEach((row) => {
    if (row.key === "special") {
      defaults.special = {
        key: "special",
        label: row.label || defaults.special.label,
        durationDays: null,
        htg: null,
        negotiated: true,
        unlimited: true
      };
    } else if (row.key === "annual") {
      const dbDays = Number(row.duration_days);
      const dbPrice = Number(row.price_htg);
      const isLegacyAnnualRow = dbDays === 365 && (dbPrice === 10000 || dbPrice === 10250);
      defaults.annual = {
        key: "annual",
        label: isLegacyAnnualRow ? defaults.annual.label : (row.label || defaults.annual.label),
        durationDays: isLegacyAnnualRow ? 90 : (dbDays || 90),
        htg: isLegacyAnnualRow ? 2500 : (dbPrice || 2500)
      };
    } else if (defaults[row.key]) {
      defaults[row.key] = {
        key: row.key,
        label: row.label || defaults[row.key].label,
        durationDays: Number(row.duration_days) || defaults[row.key].durationDays,
        htg: Number(row.price_htg) || defaults[row.key].htg
      };
    }
  });
  return defaults;
}

/**
 * Load ONLY the authenticated client's profile, subscriptions, payments, and global PWA config.
 */
export async function syncClientWorkspaceDb({ userId, localState, operations = [], mergeStatesFn }) {
  const sb = await getSupabaseClient();
  if (!sb || !userId) return { synced: false, remoteState: null };

  const { data: existing, error: selErr } = await sb
    .from("client_workspaces")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (selErr) {
    const msg = String(selErr.message || "").toLowerCase();
    if (selErr.code === "42P01" || selErr.code === "PGRST205" || msg.includes("client_workspaces")) {
      return { synced: false, missingTable: true, remoteState: null };
    }
    throw selErr;
  }

  const remoteSnapshot = existing
    ? {
      products: Array.isArray(existing.products) ? existing.products : [],
      sales: Array.isArray(existing.sales) ? existing.sales : [],
      settings: existing.settings && typeof existing.settings === "object" ? existing.settings : {},
      deletedProducts: Array.isArray(existing.deleted_products) ? existing.deleted_products : []
    }
    : { products: [], sales: [], settings: {}, deletedProducts: [] };

  const merged = typeof mergeStatesFn === "function"
    ? mergeStatesFn(localState || {}, remoteSnapshot)
    : localState;

  const existingOpIds = Array.isArray(existing?.processed_op_ids) ? existing.processed_op_ids : [];
  const mergedOpIds = Array.from(
    new Set([
      ...existingOpIds,
      ...(operations || []).map((o) => o && o.opId).filter(Boolean)
    ])
  ).slice(-2000);

  const row = {
    user_id: userId,
    products: merged.products || [],
    sales: (merged.sales || []).map((s) => ({ ...s, synced: true })),
    settings: merged.settings || {},
    deleted_products: merged.deletedProducts || [],
    processed_op_ids: mergedOpIds,
    updated_at: new Date().toISOString()
  };

  const { error: upErr } = await sb
    .from("client_workspaces")
    .upsert(row, { onConflict: "user_id" });

  if (upErr) throw upErr;

  return {
    synced: true,
    missingTable: false,
    remoteState: {
      products: row.products,
      sales: row.sales,
      settings: row.settings,
      deletedProducts: row.deleted_products
    }
  };
}

export async function fetchClientBundle(user) {
  const sb = await getSupabaseClient();
  if (!sb || !user) return null;

  const [profileRes, subsRes, paymentsRes, cfg, plansMap] = await Promise.all([
    sb.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    sb.from("subscriptions").select("*, plans(label)").eq("user_id", user.id).order("created_at", { ascending: false }),
    sb.from("payments").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
    fetchPwaConfigDb(),
    fetchPlansDb()
  ]);

  const subs = subsRes.data || [];
  const payments = paymentsRes.data || [];
  const nowMs = Date.now();
  const activeSub = subs.find(
    (s) => s.status === "active" && (!s.expires_at || new Date(s.expires_at).getTime() > nowMs)
  );
  const latestSub = activeSub || subs[0] || null;
  const latestPay = payments[0] || null;
  const hasPreviousApproved =
    subs.some((s) => ["active", "expired", "cut"].includes(String(s.status || "").toLowerCase())) ||
    payments.some((p) => p.status === "verified");

  let effectiveStatus = latestSub?.status || "inactive";
  if (effectiveStatus === "active" && latestSub?.expires_at && new Date(latestSub.expires_at).getTime() <= nowMs) {
    effectiveStatus = "expired";
  } else if (effectiveStatus === "pending" && latestPay && latestPay.subscription_id === latestSub?.id && latestPay.status === "verified") {
    effectiveStatus = "verified";
  } else if (effectiveStatus === "pending" && latestPay && latestPay.subscription_id === latestSub?.id && latestPay.status === "rejected") {
    effectiveStatus = "rejected";
  }

  const history = subs.map((s) => ({
    id: s.id,
    planLabel: s.plans?.label || plansMap[s.plan_key]?.label || PLAN_META[s.plan_key]?.label || s.plan_key,
    amountLabel: s.amount_label,
    method: s.payment_method,
    status: s.status === "active" && s.expires_at && new Date(s.expires_at).getTime() <= nowMs ? "expired" : s.status,
    startedAt: s.started_at || s.created_at,
    expiresAt: s.expires_at
  }));

  const profileName =
    profileRes.data?.full_name ||
    user.user_metadata?.full_name ||
    user.email.split("@")[0];

  return {
    plans: plansMap,
    hasPreviousApproved,
    clientRecord: {
      id: user.id,
      name: profileName,
      email: user.email,
      planKey: latestSub?.plan_key || null,
      planLabel: latestSub
        ? (latestSub.plans?.label || plansMap[latestSub.plan_key]?.label || PLAN_META[latestSub.plan_key]?.label || latestSub.plan_key)
        : "Aucun plan",
      status: effectiveStatus,
      startedAt: latestSub?.started_at || null,
      expiresAt: latestSub?.expires_at || null,
      amountLabel: latestSub?.amount_label || "—",
      method: latestSub?.payment_method || "—",
      history
    },
    payments,
    pwaConfig: cfg || {
      maintenanceMode: false,
      pocketOptionEnabled: true,
      forexEnabled: true,
      globalNotice: "",
      whatsappNumber: PAYMENT_CONTACT.whatsappDisplay || "+50948325556",
      supportPhone: PAYMENT_CONTACT.whatsappDisplay || "+50948325556",
      swVersion: "system-pro-shell-v40"
    }
  };
}

/**
 * Submit a pending subscription & payment request for server/admin verification.
 */
export async function submitClientPaymentDb(userId, planKey, providerTxId = "", userEmail = "", fullName = "", livePlans = null) {
  const sb = await getSupabaseClient();
  const plans = livePlans || (await fetchPlansDb());
  const plan = plans[planKey] || PLAN_META[planKey];
  if (!sb || !plan) throw new Error("Plan invalide");

  if (userEmail) {
    try {
      await sb
        .from("profiles")
        .upsert(
          {
            id: userId,
            email: userEmail,
            full_name: fullName || userEmail.split("@")[0]
          },
          { onConflict: "id", ignoreDuplicates: true }
        );
    } catch (_) { }
  }

  const currency = "HTG";
  const isNegotiated = plan.key === "special" || plan.negotiated === true || plan.htg === null;
  const amountLabel = isNegotiated ? "Sur négociation" : `${Number(plan.htg).toLocaleString("fr-FR")} GDS`;
  const amountHtgDb = isNegotiated ? 1 : Math.max(1, Number(plan.htg) || 1);

  let method = "WhatsApp";
  let effectivePlanKey = plan.key;
  let subRes = await sb
    .from("subscriptions")
    .insert({
      user_id: userId,
      plan_key: effectivePlanKey,
      status: "pending",
      amount_label: amountLabel,
      payment_method: method,
      started_at: null,
      expires_at: null
    })
    .select()
    .single();

  if (subRes.error && (subRes.error.code === "23503" || String(subRes.error.message || "").toLowerCase().includes("plan_key"))) {
    effectivePlanKey = "annual";
    subRes = await sb
      .from("subscriptions")
      .insert({
        user_id: userId,
        plan_key: effectivePlanKey,
        status: "pending",
        amount_label: `${amountLabel} • ${plan.label}`,
        payment_method: method,
        started_at: null,
        expires_at: null
      })
      .select()
      .single();
  }

  if (subRes.error && String(subRes.error.message || "").toLowerCase().includes("payment_method")) {
    method = "MonCash";
    subRes = await sb
      .from("subscriptions")
      .insert({
        user_id: userId,
        plan_key: effectivePlanKey,
        status: "pending",
        amount_label: effectivePlanKey !== plan.key ? `${amountLabel} • ${plan.label}` : amountLabel,
        payment_method: method,
        started_at: null,
        expires_at: null
      })
      .select()
      .single();
  }

  if (subRes.error) throw subRes.error;
  const sub = subRes.data;

  const paymentRow = {
    user_id: userId,
    subscription_id: sub.id,
    plan_key: effectivePlanKey,
    provider: method,
    amount_label: effectivePlanKey !== plan.key ? `${amountLabel} • ${plan.label}` : amountLabel,
    amount_htg: amountHtgDb,
    currency,
    status: "pending"
  };
  if (providerTxId) {
    paymentRow.provider_tx_id = providerTxId;
  }

  let payRes = await sb.from("payments").insert(paymentRow);
  if (payRes.error && method === "WhatsApp" && String(payRes.error.message || "").toLowerCase().includes("provider")) {
    paymentRow.provider = "MonCash";
    payRes = await sb.from("payments").insert(paymentRow);
  }

  if (payRes.error) throw payRes.error;
  return { plan, amountLabel, method: paymentRow.provider, subscriptionId: sub.id };
}

/**
 * Fetch live signals from Supabase ONLY when online.
 */
export async function fetchSignalsDb(pwaConfig) {
  if (!navigator.onLine) return null;
  const sb = await getSupabaseClient();
  if (!sb) return null;

  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from("signals")
    .select("*")
    .eq("is_live", true)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    console.warn("Signals query blocked or failed:", error.message);
    return { pocketOption: [], forex: [], generatedAt: new Date().toLocaleTimeString(), empty: true };
  }

  const rows = data || [];
  const pocketOption = pwaConfig.pocketOptionEnabled
    ? rows
      .filter((r) => r.market === "pocket_option")
      .map((r) => ({
        id: r.id,
        pair: r.pair,
        timeframe: r.timeframe || "1 min",
        action: r.direction,
        confidence: r.confidence || 85,
        time: new Date(r.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      }))
    : [];

  const forex = pwaConfig.forexEnabled
    ? rows
      .filter((r) => r.market === "forex")
      .map((r) => ({
        id: r.id,
        pair: r.pair,
        action: r.direction,
        entry: r.entry_price || "—",
        tp: r.take_profit || "—",
        sl: r.stop_loss || "—",
        confidence: r.confidence || 85,
        time: new Date(r.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      }))
    : [];

  return {
    pocketOption,
    forex,
    empty: rows.length === 0,
    generatedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  };
}

/**
 * Admin: load all users, subscriptions, payments, PWA config, and live signals.
 */
export async function fetchAdminBundle() {
  const sb = await getSupabaseClient();
  if (!sb) return null;

  const [profilesRes, subsRes, paymentsRes, cfg, signalsData, plansMap] = await Promise.all([
    sb.from("profiles").select("*").order("created_at", { ascending: false }),
    sb.from("subscriptions").select("*, plans(label)").order("created_at", { ascending: false }),
    sb.from("payments").select("*").order("created_at", { ascending: false }),
    fetchPwaConfigDb(),
    sb.from("signals").select("*").eq("is_live", true).order("created_at", { ascending: false }).limit(20),
    fetchPlansDb()
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (subsRes.error) throw subsRes.error;
  if (paymentsRes.error) throw paymentsRes.error;
  if (signalsData.error) throw signalsData.error;

  const profiles = profilesRes.data || [];
  const subs = subsRes.data || [];
  const payments = paymentsRes.data || [];
  const profileById = new Map(profiles.map((p) => [p.id, p]));

  const realPaymentHtg = (pay) => {
    const num = Number(pay.amount_htg || 0);
    if (num <= 1 && /n[eé]gociation/i.test(String(pay.amount_label || ""))) return 0;
    return Number(num || String(pay.amount_label || "").replace(/[^\d]/g, "") || 0);
  };

  const users = profiles.map((p) => {
    const userSubs = subs.filter((s) => s.user_id === p.id);
    const userVerifiedPayments = payments.filter((pay) => pay.user_id === p.id && pay.status === "verified");
    const paidTotalHtg = userVerifiedPayments.reduce((sum, pay) => sum + realPaymentHtg(pay), 0);
    const latest = userSubs[0] || null;
    const latestPay = payments.find((pay) => pay.user_id === p.id) || null;
    let status = latest?.status || "inactive";
    if (status === "pending" && latestPay && latestPay.subscription_id === latest?.id && latestPay.status === "verified") {
      status = "verified";
    } else if (status === "pending" && latestPay && latestPay.subscription_id === latest?.id && latestPay.status === "rejected") {
      status = "rejected";
    }
    return {
      id: p.id,
      latestSubscriptionId: latest?.id || null,
      name: p.full_name || p.email.split("@")[0],
      email: p.email,
      createdAt: p.created_at || null,
      paidCount: userVerifiedPayments.length,
      paidTotalHtg,
      planKey: latest?.plan_key || null,
      planLabel: latest ? (latest.plans?.label || plansMap[latest.plan_key]?.label || PLAN_META[latest.plan_key]?.label || latest.plan_key) : "Aucun plan",
      status,
      startedAt: latest?.started_at || null,
      expiresAt: latest?.expires_at || null,
      amountLabel: latest?.amount_label || "—",
      method: latest?.payment_method || "—"
    };
  });

  const mappedPayments = payments.map((pay) => ({
    id: pay.id,
    userId: pay.user_id,
    subscriptionId: pay.subscription_id,
    planKey: pay.plan_key,
    userEmail: profileById.get(pay.user_id)?.email || pay.user_id,
    userName: profileById.get(pay.user_id)?.full_name || "",
    method: pay.provider,
    providerTxId: pay.provider_tx_id || "",
    amountLabel: pay.amount_label,
    htgValue: realPaymentHtg(pay),
    status: pay.status,
    verifiedAt: pay.verified_at || null,
    createdAt: pay.created_at
  }));

  const mappedSubscriptions = subs.map((s) => ({
    id: s.id,
    userId: s.user_id,
    userEmail: profileById.get(s.user_id)?.email || s.user_id,
    userName: profileById.get(s.user_id)?.full_name || "",
    planKey: s.plan_key,
    planLabel: s.plans?.label || plansMap[s.plan_key]?.label || PLAN_META[s.plan_key]?.label || s.plan_key,
    status: s.status === "active" && s.expires_at && new Date(s.expires_at).getTime() <= Date.now() ? "expired" : s.status,
    amountLabel: s.amount_label,
    method: s.payment_method,
    startedAt: s.started_at || null,
    expiresAt: s.expires_at || null,
    createdAt: s.created_at
  }));

  return {
    plans: plansMap,
    users,
    subscriptions: mappedSubscriptions,
    payments: mappedPayments,
    pwaConfig: cfg || {
      maintenanceMode: false,
      pocketOptionEnabled: true,
      forexEnabled: true,
      globalNotice: "",
      whatsappNumber: PAYMENT_CONTACT.whatsappDisplay || "+50948325556",
      supportPhone: PAYMENT_CONTACT.whatsappDisplay || "+50948325556",
      swVersion: "system-pro-shell-v40"
    },
    rawSignals: signalsData.data || []
  };
}

export async function adminUserActionDb(userId, latestSubscriptionId, action, negotiatedAmount = 0) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const now = Date.now();
  const negAmt = Math.max(0, Math.round(Number(negotiatedAmount) || 0));

  if (action === "activate30" || action === "renew30" || action === "activate90" || action === "activate365" || action === "activate_unlimited" || action === "activate1825") {
    const plansMap = await fetchPlansDb();
    const isUnlimited = action === "activate_unlimited" || action === "activate1825";
    const key = isUnlimited ? "special" : (action === "activate90" || action === "activate365") ? "annual" : action === "renew30" ? "renewal" : "first";
    const plan = plansMap[key] || PLAN_META[key];
    const days = isUnlimited ? null : (Number(plan.durationDays) || (key === "annual" ? 90 : 30));

    if (key === "special") {
      try {
        await sb.from("plans").upsert(
          { key: "special", label: plan.label, duration_days: 99999, price_htg: 1, is_active: true },
          { onConflict: "key" }
        );
      } catch (_) {}
    }

    let baseMs = now;
    if (action === "renew30" && latestSubscriptionId) {
      const { data: prevSub } = await sb
        .from("subscriptions")
        .select("expires_at")
        .eq("id", latestSubscriptionId)
        .maybeSingle();
      const prevExp = prevSub?.expires_at ? new Date(prevSub.expires_at).getTime() : 0;
      if (prevExp > now) baseMs = prevExp;
    }

    const amountLabel = isUnlimited
      ? (negAmt > 0 ? `${negAmt.toLocaleString("fr-FR")} GDS (Négocié)` : "Sur négociation")
      : `${Number(plan.htg).toLocaleString("fr-FR")} GDS`;

    const { data: insertedSub, error } = await sb
      .from("subscriptions")
      .insert({
        user_id: userId,
        plan_key: plan.key,
        status: "active",
        amount_label: amountLabel,
        payment_method: "Admin",
        started_at: new Date(now).toISOString(),
        expires_at: isUnlimited ? null : new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString()
      })
      .select("id")
      .single();
    if (error) throw error;

    if (isUnlimited && negAmt > 0) {
      const nowIso = new Date(now).toISOString();
      const payRow = {
        user_id: userId,
        subscription_id: insertedSub?.id || null,
        plan_key: plan.key,
        provider: "WhatsApp",
        amount_label: amountLabel,
        amount_htg: negAmt,
        currency: "HTG",
        status: "verified",
        verified_at: nowIso
      };
      let payRes = await sb.from("payments").insert(payRow);
      if (payRes.error && String(payRes.error.message || "").toLowerCase().includes("provider")) {
        payRow.provider = "MonCash";
        payRes = await sb.from("payments").insert(payRow);
      }
      if (payRes.error) throw payRes.error;
    }
    return;
  }

  if (!latestSubscriptionId) return;

  if (action === "cut") {
    const { error } = await sb
      .from("subscriptions")
      .update({ status: "cut" })
      .eq("id", latestSubscriptionId);
    if (error) throw error;
  } else if (action === "reactivate") {
    const { data: sub } = await sb
      .from("subscriptions")
      .select("expires_at")
      .eq("id", latestSubscriptionId)
      .single();
    const hasFuture = !sub?.expires_at || new Date(sub.expires_at).getTime() > now;
    const { error } = await sb
      .from("subscriptions")
      .update({ status: hasFuture ? "active" : "expired" })
      .eq("id", latestSubscriptionId);
    if (error) throw error;
  }
}

export async function adminSetNegotiatedAmountDb(payment, amountHtg) {
  const sb = await getSupabaseClient();
  if (!sb || !payment?.id) throw new Error("Paiement introuvable.");
  const amount = Math.round(Number(amountHtg) || 0);
  if (amount <= 0) throw new Error("Entrez un montant valide supérieur à 0 GDS.");
  const amountLabel = `${amount.toLocaleString("fr-FR")} GDS (Négocié)`;

  const { error: payErr } = await sb
    .from("payments")
    .update({ amount_htg: amount, amount_label: amountLabel })
    .eq("id", payment.id);
  if (payErr) throw payErr;

  if (payment.subscriptionId) {
    await sb
      .from("subscriptions")
      .update({ amount_label: amountLabel })
      .eq("id", payment.subscriptionId);
  }
  return { amount, amountLabel };
}

export async function adminRecordNegotiatedPaymentDb({ userId, amountHtg, note = "", activateUnlimited = true }) {
  const sb = await getSupabaseClient();
  if (!sb || !userId) throw new Error("Sélectionnez un client.");
  const amount = Math.round(Number(amountHtg) || 0);
  if (amount <= 0) throw new Error("Entrez un montant valide supérieur à 0 GDS.");
  const nowIso = new Date().toISOString();
  const amountLabel = `${amount.toLocaleString("fr-FR")} GDS (Négocié)`;

  try {
    await sb.from("plans").upsert(
      { key: "special", label: "Achat (OFFRE SPÉCIALE)", duration_days: 99999, price_htg: 1, is_active: true },
      { onConflict: "key" }
    );
  } catch (_) {}

  let subId = null;
  if (activateUnlimited) {
    const { data: sub, error: subErr } = await sb
      .from("subscriptions")
      .insert({
        user_id: userId,
        plan_key: "special",
        status: "active",
        amount_label: amountLabel,
        payment_method: "Admin",
        started_at: nowIso,
        expires_at: null
      })
      .select("id")
      .single();
    if (subErr) throw subErr;
    subId = sub?.id || null;
  }

  const payRow = {
    user_id: userId,
    subscription_id: subId,
    plan_key: "special",
    provider: "WhatsApp",
    amount_label: amountLabel,
    amount_htg: amount,
    currency: "HTG",
    status: "verified",
    verified_at: nowIso
  };
  if (String(note || "").trim()) {
    payRow.provider_tx_id = `NEG-${Date.now().toString().slice(-6)}-${String(note).trim().slice(0, 40)}`;
  }
  let payRes = await sb.from("payments").insert(payRow);
  if (payRes.error && String(payRes.error.message || "").toLowerCase().includes("provider")) {
    payRow.provider = "MonCash";
    payRes = await sb.from("payments").insert(payRow);
  }
  if (payRes.error) throw payRes.error;
  return { amount, amountLabel, subscriptionId: subId };
}

export async function adminPaymentActionDb(payment, action) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const now = new Date();
  const isVerifyAction = action === "verify" || action === "verify_only";
  const nextStatus = isVerifyAction ? "verified" : "rejected";

  const { error: payErr } = await sb
    .from("payments")
    .update({
      status: nextStatus,
      verified_at: isVerifyAction ? now.toISOString() : null
    })
    .eq("id", payment.id);
  if (payErr) throw payErr;

  if (action === "verify" && payment.subscriptionId) {
    const amtUpper = String(payment.amountLabel || "").toUpperCase();
    const isSpecialUnlimited =
      payment.planKey === "special" ||
      amtUpper.includes("NÉGOCIATION") ||
      amtUpper.includes("NEGOCIATION") ||
      amtUpper.includes("OFFRE SP");
    const days = isSpecialUnlimited ? null : (PLAN_META[payment.planKey]?.durationDays || 30);
    const expiresAt = isSpecialUnlimited ? null : new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    const { error: subErr } = await sb
      .from("subscriptions")
      .update({
        status: "active",
        started_at: now.toISOString(),
        expires_at: expiresAt
      })
      .eq("id", payment.subscriptionId);
    if (subErr) throw subErr;
  } else if (action === "reject" && payment.subscriptionId) {
    let rejErr = (await sb
      .from("subscriptions")
      .update({ status: "rejected" })
      .eq("id", payment.subscriptionId)).error;
    if (rejErr && String(rejErr.message || "").toLowerCase().includes("status")) {
      rejErr = (await sb
        .from("subscriptions")
        .update({ status: "cut" })
        .eq("id", payment.subscriptionId)).error;
    }
    if (rejErr) throw rejErr;
  }
}

export async function adminUpdatePlanPricesDb({ priceFirst, priceRenewal, priceAnnual }) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const rows = [
    { key: "first", label: "Première souscription", duration_days: 30, price_htg: Math.max(1, Math.round(Number(priceFirst) || 1250)), is_active: true },
    { key: "renewal", label: "Renouvellement mensuel", duration_days: 30, price_htg: Math.max(1, Math.round(Number(priceRenewal) || 1000)), is_active: true },
    { key: "annual", label: "Abonnement 3 mois", duration_days: 90, price_htg: Math.max(1, Math.round(Number(priceAnnual) || 2500)), is_active: true },
    { key: "special", label: "Achat (OFFRE SPÉCIALE)", duration_days: 99999, price_htg: 1, is_active: true }
  ];
  const { error } = await sb.from("plans").upsert(rows, { onConflict: "key" });
  if (error) throw error;
}

export async function adminUpdatePwaConfigDb(patch) {
  const sb = await getSupabaseClient();
  if (!sb) return { savedContactColumns: false };
  const payload = {};
  if (typeof patch.maintenanceMode === "boolean") payload.maintenance_mode = patch.maintenanceMode;
  if (typeof patch.pocketOptionEnabled === "boolean") payload.pocket_option_enabled = patch.pocketOptionEnabled;
  if (typeof patch.forexEnabled === "boolean") payload.forex_enabled = patch.forexEnabled;
  if (typeof patch.globalNotice === "string") payload.global_notice = patch.globalNotice;

  const hasContacts = typeof patch.whatsappNumber === "string" || typeof patch.supportPhone === "string";
  if (typeof patch.whatsappNumber === "string") payload.whatsapp_number = patch.whatsappNumber.trim();
  if (typeof patch.supportPhone === "string") payload.support_phone = patch.supportPhone.trim();

  const { error } = await sb.from("pwa_config").update(payload).eq("id", 1);
  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (hasContacts && (error.code === "42703" || error.code === "PGRST204" || msg.includes("whatsapp_number") || msg.includes("support_phone"))) {
      delete payload.whatsapp_number;
      delete payload.support_phone;
      if (Object.keys(payload).length > 0) {
        const retry = await sb.from("pwa_config").update(payload).eq("id", 1);
        if (retry.error) throw retry.error;
      }
      return { savedContactColumns: false };
    }
    throw error;
  }
  return { savedContactColumns: true };
}

export async function adminResetRevenueDb(resetIso = new Date().toISOString()) {
  const sb = await getSupabaseClient();
  if (!sb) return { syncedToDb: false, resetAt: resetIso };

  const { error } = await sb
    .from("pwa_config")
    .update({ revenue_reset_at: resetIso })
    .eq("id", 1);

  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (error.code === "42703" || error.code === "PGRST204" || msg.includes("revenue_reset_at")) {
      try {
        localStorage.setItem(REVENUE_RESET_FALLBACK_KEY, resetIso);
      } catch {
        // Ignore storage errors
      }
      return { syncedToDb: false, resetAt: resetIso };
    }
    throw error;
  }

  try {
    localStorage.removeItem(REVENUE_RESET_FALLBACK_KEY);
  } catch {
    // Ignore storage errors
  }
  return { syncedToDb: true, resetAt: resetIso };
}

export async function adminPublishSignalDb(signal) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("signals").insert({
    market: signal.market,
    pair: signal.pair,
    timeframe: signal.timeframe || null,
    direction: signal.direction,
    entry_price: signal.entry_price || null,
    take_profit: signal.take_profit || null,
    stop_loss: signal.stop_loss || null,
    confidence: Number(signal.confidence || 86),
    is_live: true
  });
  if (error) throw error;
}

export async function adminRemoveSignalDb(signalId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb
    .from("signals")
    .update({ is_live: false })
    .eq("id", signalId);
  if (error) throw error;
}

const NOTE_TTL_MS = 72 * 60 * 60 * 1000;

function isMissingNotesTableError(error) {
  if (!error) return false;
  const msg = String(error.message || "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("admin_notes") && (msg.includes("does not exist") || msg.includes("schema cache"))
  );
}

/**
 * Fetch active admin notes (< 72h) visible to clients and admins.
 */
export async function fetchAdminNotesDb() {
  const sb = await getSupabaseClient();
  if (!sb) return { missingTable: false, notes: [] };

  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from("admin_notes")
    .select("id, title, message, created_at, expires_at")
    .gt("expires_at", nowIso)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingNotesTableError(error)) {
      return { missingTable: true, notes: [] };
    }
    throw error;
  }

  return {
    missingTable: false,
    notes: (data || []).map((r) => ({
      id: r.id,
      title: r.title || "",
      message: r.message || "",
      createdAt: r.created_at,
      expiresAt: r.expires_at
    }))
  };
}

/**
 * Admin: create a new note that automatically expires in 72 hours (3 days).
 */
export async function adminCreateNoteDb(title, message, userId = null) {
  const sb = await getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré");
  const cleanMsg = String(message || "").trim();
  if (!cleanMsg) throw new Error("Veuillez écrire un message.");

  const now = Date.now();
  const expiresAt = new Date(now + NOTE_TTL_MS).toISOString();
  const { data, error } = await sb
    .from("admin_notes")
    .insert({
      title: String(title || "").trim(),
      message: cleanMsg,
      created_by: userId || null,
      expires_at: expiresAt
    })
    .select("id, title, message, created_at, expires_at")
    .single();

  if (error) {
    if (isMissingNotesTableError(error)) {
      throw new Error("Exécutez d’abord supabase/migration_admin_notes.sql dans Supabase → SQL Editor.");
    }
    throw error;
  }

  return {
    id: data.id,
    title: data.title || "",
    message: data.message || "",
    createdAt: data.created_at,
    expiresAt: data.expires_at
  };
}

/**
 * Admin: manually delete an admin note.
 */
export async function adminDeleteNoteDb(noteId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("admin_notes").delete().eq("id", noteId);
  if (error) throw error;
}

/**
 * Subscribe to real-time admin_notes changes even for unauthenticated visitors.
 */
export async function subscribePublicNotesRealtime(onChange) {
  const sb = await getSupabaseClient();
  if (!sb) return () => { };

  const channel = sb
    .channel("public-admin-notes")
    .on("postgres_changes", { event: "*", schema: "public", table: "admin_notes" }, onChange)
    .subscribe();

  return () => {
    sb.removeChannel(channel);
  };
}

/**
 * Subscribe to real-time Postgres changes for an authenticated client.
 */
export async function subscribeClientRealtime(userId, onChange) {
  const sb = await getSupabaseClient();
  if (!sb || !userId) return () => { };

  const channel = sb
    .channel(`client-live-${userId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "pwa_config" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions", filter: `user_id=eq.${userId}` }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "signals" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "admin_notes" }, onChange)
    .subscribe();

  return () => {
    sb.removeChannel(channel);
  };
}

/**
 * Subscribe to real-time Postgres changes for the Admin portal.
 */
export async function subscribeAdminRealtime(onChange) {
  const sb = await getSupabaseClient();
  if (!sb) return () => { };

  const channel = sb
    .channel("admin-live-board")
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "pwa_config" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "signals" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "admin_notes" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "promoters" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "promo_redemptions" }, onChange)
    .subscribe();

  return () => {
    sb.removeChannel(channel);
  };
}

function isMissingPromotersError(error) {
  if (!error) return false;
  const msg = String(error.message || "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "42883" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    ((msg.includes("promoters") || msg.includes("promo_redemptions") || msg.includes("validate_promo_code")) &&
      (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")))
  );
}

/**
 * Verify whether an optional promo code exists and is active before signup.
 */
export async function validatePromoCodeDb(rawCode) {
  const clean = String(rawCode || "").trim().toUpperCase();
  if (!clean) return { valid: true, promoCode: "" };

  const sb = await getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré");

  const { data, error } = await sb.rpc("validate_promo_code", { p_code: clean });
  if (error) {
    if (isMissingPromotersError(error)) {
      throw new Error("Système code promo non initialisé dans Supabase. Exécutez supabase/migration_promoters.sql.");
    }
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.valid) {
    return { valid: false, promoCode: "" };
  }
  return { valid: true, promoCode: row.promo_code || clean };
}

/**
 * Admin: fetch all promoters and promo redemptions for 30-day historicity.
 */
const PROMOTER_PAYOUT_FALLBACK_KEY = "system_pro_promoter_payouts_v1";

function readPromoterPayoutFallback() {
  try { return JSON.parse(localStorage.getItem(PROMOTER_PAYOUT_FALLBACK_KEY) || "null") || {}; }
  catch { return {}; }
}

export async function fetchPromotersBundleDb() {
  const sb = await getSupabaseClient();
  if (!sb) return { missingTable: false, promoters: [], redemptions: [] };

  const [promRes, redRes] = await Promise.all([
    sb.from("promoters").select("*").order("created_at", { ascending: false }),
    sb.from("promo_redemptions").select("*").order("created_at", { ascending: false })
  ]);

  if (promRes.error || redRes.error) {
    const err = promRes.error || redRes.error;
    if (isMissingPromotersError(err)) {
      return { missingTable: true, promoters: [], redemptions: [] };
    }
    throw err;
  }

  const fbMap = readPromoterPayoutFallback();
  return {
    missingTable: false,
    promoters: (promRes.data || []).map((p) => {
      const fb = fbMap[p.id] || {};
      return {
        id: p.id,
        name: p.name,
        promoCode: p.promo_code,
        isActive: Boolean(p.is_active),
        commissionResetAt: p.commission_reset_at || fb.commissionResetAt || null,
        totalPaidGds: Number(p.total_paid_gds ?? fb.totalPaidGds ?? 0),
        payoutCount: Number(p.payout_count ?? fb.payoutCount ?? 0),
        lastPaidAt: p.last_paid_at || fb.lastPaidAt || null,
        createdAt: p.created_at
      };
    }),
    redemptions: (redRes.data || []).map((r) => ({
      id: r.id,
      promoterId: r.promoter_id,
      promoCode: r.promo_code,
      userId: r.user_id,
      userEmail: r.user_email,
      userName: r.user_name || "",
      createdAt: r.created_at
    }))
  };
}

/**
 * Admin: add a promoter and persist their auto-generated unique promo code.
 */
export async function adminCreatePromoterDb(name, promoCodeGenerator, userId = null) {
  const sb = await getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré");
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Veuillez saisir le nom du promoteur.");

  const existing = await fetchPromotersBundleDb();
  if (existing.missingTable) {
    throw new Error("Exécutez d’abord supabase/migration_promoters.sql dans Supabase → SQL Editor.");
  }

  const usedCodes = existing.promoters.map((p) => p.promoCode);
  for (let i = 0; i < 4; i += 1) {
    const code = promoCodeGenerator(cleanName, usedCodes);
    const { data, error } = await sb
      .from("promoters")
      .insert({
        name: cleanName,
        promo_code: code,
        is_active: true,
        created_by: userId || null
      })
      .select("*")
      .single();

    if (!error && data) {
      return {
        id: data.id,
        name: data.name,
        promoCode: data.promo_code,
        isActive: Boolean(data.is_active),
        createdAt: data.created_at
      };
    }
    if (error && error.code === "23505") {
      usedCodes.push(code);
      continue;
    }
    if (isMissingPromotersError(error)) {
      throw new Error("Exécutez d’abord supabase/migration_promoters.sql dans Supabase → SQL Editor.");
    }
    throw error;
  }

  throw new Error("Impossible de générer un code promo unique, réessayez.");
}

export async function adminTogglePromoterDb(promoterId, isActive) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb
    .from("promoters")
    .update({ is_active: Boolean(isActive) })
    .eq("id", promoterId);
  if (error) throw error;
}

export async function adminValidatePromoterPayoutDb(promoter, paidAmountGds = 0) {
  const sb = await getSupabaseClient();
  if (!sb || !promoter?.id) return { syncedToDb: false };
  const nowIso = new Date().toISOString();
  const nextTotal = (Number(promoter.totalPaidGds) || 0) + Math.max(0, Math.round(Number(paidAmountGds) || 0));
  const nextCount = (Number(promoter.payoutCount) || 0) + 1;

  const fbMap = readPromoterPayoutFallback();
  fbMap[promoter.id] = {
    commissionResetAt: nowIso,
    totalPaidGds: nextTotal,
    payoutCount: nextCount,
    lastPaidAt: nowIso
  };
  try { localStorage.setItem(PROMOTER_PAYOUT_FALLBACK_KEY, JSON.stringify(fbMap)); } catch { }

  const { error } = await sb
    .from("promoters")
    .update({
      commission_reset_at: nowIso,
      total_paid_gds: nextTotal,
      payout_count: nextCount,
      last_paid_at: nowIso
    })
    .eq("id", promoter.id);

  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (error.code === "42703" || error.code === "PGRST204" || msg.includes("commission_reset_at") || msg.includes("total_paid_gds")) {
      return { syncedToDb: false, resetAt: nowIso, totalPaidGds: nextTotal };
    }
    throw error;
  }
  return { syncedToDb: true, resetAt: nowIso, totalPaidGds: nextTotal };
}

export async function adminDeletePromoterDb(promoterId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("promoters").delete().eq("id", promoterId);
  if (error) throw error;
}

export async function adminDeletePaymentDb(paymentId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("payments").delete().eq("id", paymentId);
  if (error) throw error;
}

export async function adminClearPaymentsHistoryDb() {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("payments").delete().not("id", "is", null);
  if (error) throw error;
}

export async function adminDeleteSubscriptionDb(subscriptionId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("subscriptions").delete().eq("id", subscriptionId);
  if (error) throw error;
}

export async function adminClearInactiveSubscriptionsHistoryDb() {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const nowIso = new Date().toISOString();
  const { error: errStatus } = await sb
    .from("subscriptions")
    .delete()
    .in("status", ["expired", "cut", "rejected"]);
  if (errStatus) throw errStatus;
  const { error: errPast } = await sb
    .from("subscriptions")
    .delete()
    .lt("expires_at", nowIso);
  if (errPast) throw errPast;
}

export async function adminClearSubscriptionsHistoryDb() {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("subscriptions").delete().not("id", "is", null);
  if (error) throw error;
}

export async function adminDeletePromoRedemptionDb(redemptionId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.from("promo_redemptions").delete().eq("id", redemptionId);
  if (error) throw error;
}

export async function adminClearPromoRedemptionsDb(promoterId = "all") {
  const sb = await getSupabaseClient();
  if (!sb) return;
  let query = sb.from("promo_redemptions").delete();
  query = promoterId && promoterId !== "all" ? query.eq("promoter_id", promoterId) : query.not("id", "is", null);
  const { error } = await query;
  if (error) throw error;
}

export async function adminDeleteUserAccountDb(userId) {
  const sb = await getSupabaseClient();
  if (!sb) return;
  const { error } = await sb.rpc("admin_delete_user_account", { target_user_id: userId });
  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (error.code === "42883" || error.code === "PGRST202" || msg.includes("admin_delete_user_account")) {
      throw new Error("Exécutez d’abord supabase/migration_admin_deletions.sql dans Supabase → SQL Editor.");
    }
    throw error;
  }
}

/**
 * Fetch real-time multi-timeframe OHLC market candles from the Supabase Edge Function.
 * Never returns simulated/random fallback prices.
 */
export async function fetchRealtimeMarketBundle(timeframe = "M1") {
  if (!navigator.onLine) {
    return {
      dataReliable: false,
      source: "offline",
      reason: "Connexion internet requise pour recevoir les données marché temps réel.",
      candles: {},
      htfCandles: {},
      otcAvailable: false
    };
  }

  const sb = await getSupabaseClient();
  if (!sb) {
    return {
      dataReliable: false,
      source: "none",
      reason: "Supabase non configuré : aucune source de données marché temps réel connectée.",
      candles: {},
      htfCandles: {},
      otcAvailable: false
    };
  }

  const { data: sessionData } = await sb.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (!accessToken) {
    return {
      dataReliable: false,
      source: "unauthenticated",
      reason: "Connectez-vous pour synchroniser le flux marché temps réel.",
      candles: {},
      htfCandles: {},
      otcAvailable: false
    };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8500);
  try {
    const res = await fetch(
      `./api/realtime-signals?tf=${encodeURIComponent(timeframe)}&_ts=${Date.now()}`,
      {
        method: "GET",
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${accessToken}`
        },
        signal: controller.signal
      }
    );
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        dataReliable: false,
        marketOpen: false,
        source: "error",
        reason: body?.error || `Flux temps réel indisponible (HTTP ${res.status}).`,
        candles: {},
        htfCandles: {},
        otcAvailable: false
      };
    }
    return body;
  } catch (err) {
    return {
      dataReliable: false,
      marketOpen: false,
      source: "network_error",
      reason: `Impossible de joindre /api/realtime-signals (${err?.name === "AbortError" ? "délai dépassé" : "serveur inaccessible"}).`,
      candles: {},
      htfCandles: {},
      otcAvailable: false
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function upsertSignalLogDb(entry) {
  const sb = await getSupabaseClient();
  if (!sb || !entry) return;
  const payload = {
    market: entry.marketKey,
    pair: entry.pairRaw,
    timeframe: entry.timeframeCode,
    expiration_sec: entry.expirationSec,
    direction: entry.action,
    entry_price: entry.entryNum,
    exit_price: typeof entry.exitNum === "number" ? entry.exitNum : null,
    result: entry.result || "PENDING",
    technical_score: Math.round(entry.technicalScore || 0),
    config_tag: entry.configTag || "CONFLUENCE_V2",
    candle_start_ms: entry.candleStartMs,
    emitted_at: entry.emittedAt || new Date().toISOString(),
    closed_at: entry.closedAt || null
  };
  await sb
    .from("signal_logs")
    .upsert(payload, { onConflict: "market,pair,timeframe,candle_start_ms" })
    .then(() => null)
    .catch(() => null);
}

export async function fetchSignalLogsDb(limit = 200) {
  const sb = await getSupabaseClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("signal_logs")
    .select("*")
    .order("emitted_at", { ascending: false })
    .limit(limit);
  if (error || !Array.isArray(data)) return [];
  return data.map((r) => ({
    id: r.id,
    marketKey: r.market,
    market: r.market === "pocket_option" ? "Pocket Option" : "Forex",
    pairRaw: r.pair,
    timeframeCode: r.timeframe,
    expirationSec: r.expiration_sec,
    action: r.direction,
    entryNum: r.entry_price,
    exitNum: r.exit_price,
    result: r.result,
    technicalScore: r.technical_score,
    configTag: r.config_tag,
    candleStartMs: r.candle_start_ms,
    emittedAt: r.emitted_at,
    closedAt: r.closed_at
  }));
}
