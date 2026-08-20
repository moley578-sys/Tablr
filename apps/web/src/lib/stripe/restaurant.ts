import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto/secrets";
import { publicOrigin } from "@/lib/site-url";

const PLATFORM_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();

export function appOrigin() {
  return publicOrigin();
}

export function restaurantCheckoutUrl(projectId: string) {
  return `${appOrigin()}/api/projects/${projectId}/checkout`;
}

function looksLikeSecretKey(value: string) {
  return /^sk_(test|live)_[A-Za-z0-9]+$/.test(value.trim());
}

function looksLikePaymentLink(value: string) {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      (url.hostname === "buy.stripe.com" ||
        url.hostname.endsWith(".stripe.com"))
    );
  } catch {
    return false;
  }
}

export async function stripeGet(secret: string, pathname: string) {
  const res = await fetch(`https://api.stripe.com/v1${pathname}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

export async function stripePost(
  secret: string,
  pathname: string,
  form: Record<string, string>,
) {
  const res = await fetch(`https://api.stripe.com/v1${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

export type StripePublicStatus = {
  connected: boolean;
  livemode: boolean | null;
  last4: string | null;
  paymentLink: boolean;
};

export async function getStripePublicStatus(
  ownerId: string,
): Promise<StripePublicStatus> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("owner_connections")
    .select("status, metadata")
    .eq("owner_id", ownerId)
    .eq("provider", "stripe")
    .maybeSingle();
  if (!data || data.status !== "connected") {
    return { connected: false, livemode: null, last4: null, paymentLink: false };
  }
  const meta = (data.metadata || {}) as Record<string, unknown>;
  return {
    connected: true,
    livemode: typeof meta.livemode === "boolean" ? meta.livemode : null,
    last4: typeof meta.last4 === "string" ? meta.last4 : null,
    paymentLink: Boolean(meta.payment_link),
  };
}

export async function saveRestaurantStripeKey(opts: {
  ownerId: string;
  projectId: string;
  secretKey: string;
  paymentLink?: string;
}) {
  const secret = opts.secretKey.trim();
  if (!looksLikeSecretKey(secret)) {
    throw new Error(
      "That is not a Stripe secret key. Paste the sk_test_ or sk_live_ key from Stripe Developers → API keys. Use sk_test_ to place orders without charging a real card.",
    );
  }
  if (
    PLATFORM_KEY &&
    secret === PLATFORM_KEY &&
    !secret.startsWith("sk_test_")
  ) {
    throw new Error("Use the restaurant's Stripe secret key, not Tablr's.");
  }

  const paymentLink = (opts.paymentLink || "").trim();
  if (paymentLink && !looksLikePaymentLink(paymentLink)) {
    throw new Error("Payment link must be a https://buy.stripe.com/… URL.");
  }

  const account = await stripeGet(secret, "/account");
  if (!account.ok) {
    const message =
      account.body?.error?.message ||
      "Stripe rejected that key. Check that it is a secret key, not a publishable key.";
    throw new Error(message);
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("owner_connections")
    .select("id, metadata")
    .eq("owner_id", opts.ownerId)
    .eq("provider", "stripe")
    .maybeSingle();

  const prevMeta = (existing?.metadata || {}) as Record<string, unknown>;
  const metadata = {
    ...prevMeta,
    livemode: Boolean(account.body?.livemode),
    last4: secret.slice(-4),
    masked: maskSecret(secret),
    project_id: opts.projectId,
    account_id: account.body?.id || null,
    charges_enabled: Boolean(account.body?.charges_enabled),
    ...(paymentLink ? { payment_link: paymentLink } : {}),
  };

  const row = {
    owner_id: opts.ownerId,
    provider: "stripe" as const,
    status: "connected" as const,
    external_account_id: account.body?.id || null,
    secret_ref: encryptSecret(secret),
    metadata,
  };

  if (existing?.id) {
    const { error } = await admin
      .from("owner_connections")
      .update(row)
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await admin.from("owner_connections").insert(row);
    if (error) throw new Error(error.message);
  }

  try {
    await ensureRestaurantWebhook(secret, opts.projectId, opts.ownerId);
  } catch {
    // Retrieve-on-return still confirms payment if webhook setup fails.
  }

  return {
    livemode: Boolean(account.body?.livemode),
    last4: secret.slice(-4),
    checkoutUrl: restaurantCheckoutUrl(opts.projectId),
  };
}

export async function loadRestaurantStripeSecret(ownerId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("owner_connections")
    .select("status, secret_ref, metadata")
    .eq("owner_id", ownerId)
    .eq("provider", "stripe")
    .maybeSingle();
  if (!data || data.status !== "connected" || !data.secret_ref) return null;
  return {
    secret: decryptSecret(data.secret_ref),
    metadata: (data.metadata || {}) as Record<string, unknown>,
  };
}

export async function applyRestaurantCheckoutToJob(
  projectId: string,
  ownerId: string,
  jobId?: string | null,
) {
  const stripe = await loadRestaurantStripeSecret(ownerId);
  if (!stripe) return null;
  const { publishRestaurantOrdering } = await import("@/lib/orders/surface");
  return publishRestaurantOrdering({ projectId, ownerId, jobId: jobId || null });
}

export async function ensureRestaurantWebhook(
  secret: string,
  projectId: string,
  ownerId: string,
) {
  const url = `${publicOrigin()}/api/webhooks/stripe/${projectId}`;
  const admin = createAdminClient();
  const { data } = await admin
    .from("owner_connections")
    .select("id, metadata")
    .eq("owner_id", ownerId)
    .eq("provider", "stripe")
    .maybeSingle();
  if (!data?.id) return;

  const prevMeta = (data.metadata || {}) as Record<string, unknown>;
  const created = await stripePost(secret, "/webhook_endpoints", {
    url,
    "enabled_events[0]": "checkout.session.completed",
    "enabled_events[1]": "checkout.session.expired",
    "enabled_events[2]": "checkout.session.async_payment_failed",
    description: "Tablr restaurant orders",
  });
  if (!created.ok) {
    const msg = String(created.body?.error?.message || "");
    if (/already exists|url/i.test(msg)) {
      // Stripe only returns the signing secret on create. Keep any stored secret
      // and still record the URL — success-page retrieve fulfills if webhooks fail.
      await admin
        .from("owner_connections")
        .update({
          metadata: {
            ...prevMeta,
            webhook_url: url,
            webhook_reuse: true,
          },
        })
        .eq("id", data.id);
      return;
    }
    throw new Error(msg || "Could not register Stripe webhook.");
  }
  const hookSecret = created.body?.secret;
  if (typeof hookSecret !== "string" || !hookSecret) return;

  const metadata = {
    ...prevMeta,
    webhook_url: url,
    webhook_id: created.body?.id || null,
    webhook_secret_ref: encryptSecret(hookSecret),
  };
  await admin.from("owner_connections").update({ metadata }).eq("id", data.id);
}

export async function loadRestaurantWebhookSecret(ownerId: string): Promise<string | null> {
  const stored = await loadRestaurantStripeSecret(ownerId);
  const ref = stored?.metadata?.webhook_secret_ref;
  if (typeof ref !== "string" || !ref) return null;
  return decryptSecret(ref);
}

export async function createRestaurantCheckoutSession(_opts: {
  ownerId: string;
  projectId: string;
  restaurantName: string;
  amountCents: number;
  successUrl: string;
  cancelUrl: string;
}): Promise<never> {
  throw new Error("Checkout must POST cart lines. Client-supplied amounts are not accepted.");
}
