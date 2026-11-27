// Supabase Edge Function: Autonomous Market-Driven AI Predictions (Online-Only)
// Enforces:
//   - Admin (app_metadata.role === 'admin') -> FREE access without subscription
//   - Client -> Requires active, non-expired subscription & active platform switches
//   - Cache-Control: no-store so offline clients never receive stale signals

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Cache-Control": "no-store, no-cache, must-revalidate"
};

async function fetchSpotRates() {
  try {
    const res = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY");
    if (!res.ok) return null;
    const data = await res.json();
    return data?.rates ?? null;
  } catch {
    return null;
  }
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

  const [dbSignalsRes, rates] = await Promise.all([
    supabase
      .from("signals")
      .select("*")
      .eq("is_live", true)
      .order("created_at", { ascending: false })
      .limit(20),
    fetchSpotRates()
  ]);

  const eurusd = rates?.EUR ? 1 / rates.EUR : 1.0845;
  const gbpusd = rates?.GBP ? 1 / rates.GBP : 1.2682;
  const usdjpy = rates?.JPY ? rates.JPY : 153.42;
  const gbpjpy = rates?.GBP && rates?.JPY ? rates.JPY / rates.GBP : 194.55;

  return Response.json(
    {
      role: isAdmin ? "admin_free" : "subscriber",
      config: cfg,
      spotRates: { "EUR/USD": eurusd, "GBP/USD": gbpusd, "USD/JPY": usdjpy, "GBP/JPY": gbpjpy },
      signals: dbSignalsRes.data ?? [],
      fetchedAt: new Date().toISOString()
    },
    { headers: CORS_HEADERS }
  );
});
