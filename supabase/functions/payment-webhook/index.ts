// Supabase Edge Function: MonCash verified payment webhook
// Deploy with: supabase functions deploy payment-webhook
// Secrets required: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MONCASH_WEBHOOK_SECRET

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PLAN_DAYS: Record<string, number> = {
  first: 30,
  annual: 365,
  renewal: 30
};

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase().replace(/^sha256=/, "");
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function verifyMonCashSignature(req: Request, rawBody: string): Promise<boolean> {
  const secret = Deno.env.get("MONCASH_WEBHOOK_SECRET");
  const signature = req.headers.get("x-moncash-signature") ?? "";
  if (!secret || !signature) return false;

  const providedBytes = hexToBytes(signature);
  if (!providedBytes) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expectedBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  return timingSafeEqual(new Uint8Array(expectedBuf), providedBytes);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const rawBody = await req.text();
  if (!(await verifyMonCashSignature(req, rawBody))) {
    return Response.json({ error: "Invalid MonCash webhook signature" }, { status: 401 });
  }

  let payload: {
    provider: "MonCash";
    providerTxId: string;
    paymentId: string;
  };

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (payload.provider !== "MonCash" || !payload.providerTxId || !payload.paymentId) {
    return Response.json({ error: "Invalid MonCash payload" }, { status: 400 });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  // Idempotency: prevent duplicate activation for the same provider transaction
  const { data: existingTx } = await supabase
    .from("payments")
    .select("id, status")
    .eq("provider_tx_id", payload.providerTxId)
    .maybeSingle();

  if (existingTx?.status === "verified") {
    return Response.json({ ok: true, alreadyVerified: true });
  }

  const { data: payment, error: payErr } = await supabase
    .from("payments")
    .select("id, user_id, subscription_id, plan_key, status")
    .eq("id", payload.paymentId)
    .single();

  if (payErr || !payment) {
    return Response.json({ error: "Payment record not found" }, { status: 404 });
  }

  const now = new Date();
  const days = PLAN_DAYS[payment.plan_key] ?? 30;
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();

  await supabase
    .from("payments")
    .update({
      status: "verified",
      provider_tx_id: payload.providerTxId,
      verified_at: now.toISOString()
    })
    .eq("id", payment.id);

  if (payment.subscription_id) {
    await supabase
      .from("subscriptions")
      .update({
        status: "active",
        started_at: now.toISOString(),
        expires_at: expiresAt
      })
      .eq("id", payment.subscription_id);
  }

  return Response.json({ ok: true, activatedUntil: expiresAt });
});
