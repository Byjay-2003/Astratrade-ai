// Supabase Edge Function: Real-Time Multi-Timeframe OHLC Market Feed
// Enforces:
//   - Admin (app_metadata.role === 'admin') -> FREE access without subscription
//   - Client -> Requires active, non-expired subscription & active platform switches
//   - Strict real-data policy: NEVER fabricates or simulates prices (no Math.random / Frankfurter)
//   - Pocket Option OTC: strictly blocked unless a verified synchronized OTC feed exists

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Cache-Control": "no-store, no-cache, must-revalidate"
};

const SYMBOLS = ["EUR/USD", "GBP/USD", "USD/JPY", "GBP/JPY", "XAU/USD"];

const TF_CONFIG: Record<string, { interval: string; aggFactor: number; htfInterval: string; seconds: number; subMinute?: boolean }> = {
  S5: { interval: "1min", aggFactor: 1, htfInterval: "5min", seconds: 5, subMinute: true },
  S10: { interval: "1min", aggFactor: 1, htfInterval: "5min", seconds: 10, subMinute: true },
  S15: { interval: "1min", aggFactor: 1, htfInterval: "5min", seconds: 15, subMinute: true },
  S30: { interval: "1min", aggFactor: 1, htfInterval: "5min", seconds: 30, subMinute: true },
  M1: { interval: "1min", aggFactor: 1, htfInterval: "5min", seconds: 60 },
  M2: { interval: "1min", aggFactor: 2, htfInterval: "15min", seconds: 120 },
  M3: { interval: "1min", aggFactor: 3, htfInterval: "15min", seconds: 180 },
  M5: { interval: "5min", aggFactor: 1, htfInterval: "15min", seconds: 300 },
  M10: { interval: "5min", aggFactor: 2, htfInterval: "30min", seconds: 600 },
  M15: { interval: "15min", aggFactor: 1, htfInterval: "1h", seconds: 900 },
  M30: { interval: "30min", aggFactor: 1, htfInterval: "4h", seconds: 1800 },
  H1: { interval: "1h", aggFactor: 1, htfInterval: "4h", seconds: 3600 },
  H4: { interval: "4h", aggFactor: 1, htfInterval: "1day", seconds: 14400 },
  D1: { interval: "1day", aggFactor: 1, htfInterval: "1day", seconds: 86400 }
};

interface OhlcBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const seriesCache = new Map<string, { fetchedAt: number; data: Record<string, OhlcBar[]> }>();
const CACHE_TTL_MS = 20_000;

function parseTwelveDataValues(values: Array<Record<string, string>>): OhlcBar[] {
  if (!Array.isArray(values)) return [];
  const bars: OhlcBar[] = [];
  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    const tsStr = row.datetime?.includes("T") ? `${row.datetime}Z` : `${row.datetime?.replace(" ", "T")}Z`;
    const time = Date.parse(tsStr);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    if (Number.isFinite(time) && Number.isFinite(open) && Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close)) {
      bars.push({ time, open, high, low, close });
    }
  }
  return bars;
}

function aggregateBars(bars: OhlcBar[], factor: number): OhlcBar[] {
  if (factor <= 1) return bars;
  const out: OhlcBar[] = [];
  for (let i = 0; i + factor <= bars.length; i += factor) {
    const chunk = bars.slice(i, i + factor);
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

async function fetchTwelveDataBatch(
  apiKey: string,
  interval: string,
  outputsize: number
): Promise<{ barsBySymbol: Record<string, OhlcBar[]>; error?: string }> {
  const cacheKey = `${interval}:${outputsize}`;
  const cached = seriesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { barsBySymbol: cached.data };
  }

  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(SYMBOLS.join(","))}&interval=${encodeURIComponent(interval)}&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    return { barsBySymbol: {}, error: `HTTP ${res.status} from Twelve Data` };
  }

  const json = await res.json();
  if (json?.status === "error") {
    return { barsBySymbol: {}, error: String(json.message || "Twelve Data error") };
  }

  const barsBySymbol: Record<string, OhlcBar[]> = {};
  for (const sym of SYMBOLS) {
    const entry = json[sym] || (json.meta?.symbol === sym ? json : null);
    if (entry?.values) {
      barsBySymbol[sym] = parseTwelveDataValues(entry.values);
    }
  }

  seriesCache.set(cacheKey, { fetchedAt: Date.now(), data: barsBySymbol });
  return { barsBySymbol };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } }
  );

  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData.user) {
    return Response.json({ error: "Invalid session" }, { status: 401, headers: CORS_HEADERS });
  }

  const isAdmin = authData.user.app_metadata?.role === "admin";

  const { data: cfg } = await supabase
    .from("pwa_config")
    .select("*")
    .eq("id", 1)
    .single();

  if (!isAdmin && cfg?.maintenance_mode) {
    return Response.json({ error: "Platform under maintenance" }, { status: 503, headers: CORS_HEADERS });
  }

  if (!isAdmin) {
    const { data: activeSub } = await supabase
      .from("subscriptions")
      .select("id, expires_at")
      .eq("user_id", authData.user.id)
      .eq("status", "active")
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();

    if (!activeSub) {
      return Response.json({ error: "Active subscription required" }, { status: 403, headers: CORS_HEADERS });
    }
  }

  const url = new URL(req.url);
  const tfCode = (url.searchParams.get("tf") || "M1").toUpperCase();
  const tfSpec = TF_CONFIG[tfCode] || TF_CONFIG.M1;
  const apiKey = Deno.env.get("TWELVEDATA_API_KEY") || "";

  if (!apiKey) {
    return Response.json(
      {
        role: isAdmin ? "admin_free" : "subscriber",
        timeframe: tfCode,
        dataReliable: false,
        source: "none",
        otcAvailable: false,
        reason: "Clé API temps réel manquante (TWELVEDATA_API_KEY non configurée dans Supabase Edge Functions). Signaux bloqués par sécurité.",
        candles: {},
        htfCandles: {},
        fetchedAt: new Date().toISOString()
      },
      { headers: CORS_HEADERS }
    );
  }

  if (tfSpec.subMinute) {
    return Response.json(
      {
        role: isAdmin ? "admin_free" : "subscriber",
        timeframe: tfCode,
        dataReliable: false,
        source: "twelvedata",
        otcAvailable: false,
        subMinuteUnsupported: true,
        reason: `Le timeframe ${tfCode} (< 1 min) nécessite un flux tick-par-tick dédié. Sélectionnez M1 ou supérieur pour des bougies OHLC réelles vérifiées.`,
        candles: {},
        htfCandles: {},
        fetchedAt: new Date().toISOString()
      },
      { headers: CORS_HEADERS }
    );
  }

  const primarySize = tfSpec.aggFactor > 1 ? 80 * tfSpec.aggFactor : 80;
  const [primaryRes, htfRes] = await Promise.all([
    fetchTwelveDataBatch(apiKey, tfSpec.interval, Math.min(240, primarySize)),
    tfSpec.htfInterval === tfSpec.interval
      ? Promise.resolve({ barsBySymbol: {}, error: undefined })
      : fetchTwelveDataBatch(apiKey, tfSpec.htfInterval, 60)
  ]);

  if (primaryRes.error) {
    return Response.json(
      {
        role: isAdmin ? "admin_free" : "subscriber",
        timeframe: tfCode,
        dataReliable: false,
        source: "twelvedata",
        otcAvailable: false,
        reason: `Flux marché indisponible : ${primaryRes.error}`,
        candles: {},
        htfCandles: {},
        fetchedAt: new Date().toISOString()
      },
      { headers: CORS_HEADERS }
    );
  }

  const candles: Record<string, OhlcBar[]> = {};
  const htfCandles: Record<string, OhlcBar[]> = {};
  for (const sym of SYMBOLS) {
    const raw = primaryRes.barsBySymbol[sym] || [];
    candles[sym] = aggregateBars(raw, tfSpec.aggFactor);
    htfCandles[sym] =
      tfSpec.htfInterval === tfSpec.interval
        ? candles[sym]
        : (htfRes.barsBySymbol[sym] || []);
  }

  return Response.json(
    {
      role: isAdmin ? "admin_free" : "subscriber",
      timeframe: tfCode,
      timeframeSeconds: tfSpec.seconds,
      htfInterval: tfSpec.htfInterval,
      dataReliable: Object.keys(candles).length > 0,
      source: "twelvedata",
      otcAvailable: false,
      otcBlockReason: "Actifs OTC Pocket Option bloqués : aucune source de prix OTC propriétaire synchronisée.",
      candles,
      htfCandles,
      fetchedAt: new Date().toISOString()
    },
    { headers: CORS_HEADERS }
  );
});
