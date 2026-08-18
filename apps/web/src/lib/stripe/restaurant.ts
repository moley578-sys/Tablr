import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto/secrets";
import { applyCheckoutUrlToDist } from "@/lib/github/repository";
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

async function stripeGet(secret: string, pathname: string) {
  const res = await fetch(`https://api.stripe.com/v1${pathname}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

async function stripePost(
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
      "That is not a Stripe secret key. Paste the sk_live_ or sk_test_ key from Stripe Developers → API keys.",
    );
  }
  if (PLATFORM_KEY && secret === PLATFORM_KEY) {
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
  jobId: string,
) {
  const stripe = await loadRestaurantStripeSecret(ownerId);
  const meta = stripe?.metadata || {};
  const checkoutUrl = stripe
    ? restaurantCheckoutUrl(projectId)
    : typeof meta.payment_link === "string"
      ? meta.payment_link
      : null;
  if (!checkoutUrl) return null;
  applyCheckoutUrlToDist(jobId, checkoutUrl);
  return checkoutUrl;
}

export async function createRestaurantCheckoutSession(opts: {
  ownerId: string;
  projectId: string;
  restaurantName: string;
  amountCents: number;
  successUrl: string;
  cancelUrl: string;
}) {
  const stored = await loadRestaurantStripeSecret(opts.ownerId);
  if (!stored) {
    throw new Error("This restaurant has not connected Stripe yet.");
  }
  if (!Number.isFinite(opts.amountCents) || opts.amountCents < 50) {
    throw new Error("Cart total is too small to check out.");
  }
  if (opts.amountCents > 500_000) {
    throw new Error("Cart total is too large.");
  }

  const name = opts.restaurantName || "Restaurant order";
  const session = await stripePost(stored.secret, "/checkout/sessions", {
    mode: "payment",
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(Math.round(opts.amountCents)),
    "line_items[0][price_data][product_data][name]": name,
  });
  if (!session.ok || !session.body?.url) {
    const message =
      session.body?.error?.message || "Stripe could not start checkout.";
    throw new Error(message);
  }
  return session.body.url as string;
}
