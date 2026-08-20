import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { orderPlatformFeeCents } from "@/lib/pricing";
import {
  loadRestaurantStripeSecret,
  stripeGet,
  stripePost,
} from "@/lib/stripe/restaurant";
import { publicOrigin } from "@/lib/site-url";
import { priceCart, type CartLineInput, type PricedCart } from "@/lib/orders/cart";
import { listProjectLocations } from "@/lib/orders/locations";

export type OrderPublic = {
  token: string;
  orderNumber: number | null;
  restaurantName: string;
  customerName: string | null;
  fulfillment: string;
  status: string;
  paymentStatus: string;
  locationName: string | null;
  locationAddress: string | null;
  items: {
    name: string;
    quantity: number;
    unitPriceCents: number;
    modifiers: { label: string }[];
  }[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  placedAt: string | null;
};

export type OrderRow = {
  id: string;
  project_id: string;
  owner_id: string;
  order_number: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  fulfillment: string;
  status: string;
  payment_status: string;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  platform_fee_cents: number;
  stripe_payment_intent: string | null;
  stripe_checkout_session: string | null;
  public_token: string;
  location_id: string | null;
  location_name: string | null;
  notes: string | null;
  placed_at: string;
  cart_snapshot: unknown;
};

function newToken() {
  return `ord_${randomBytes(18).toString("base64url")}`;
}

function stripePaid(session: Record<string, unknown>) {
  // Require payment_status — session.status can be "complete" before funds clear
  // on some async methods, which would mark unpaid carts as paid.
  return String(session.payment_status || "") === "paid";
}

export async function createPendingCheckout(opts: {
  projectId: string;
  items: CartLineInput[];
  taxMode?: string;
  taxRate?: number | string | null;
  locationId?: string;
  customerName?: string;
  customerPhone?: string;
  fulfillment?: string;
  notes?: string;
}): Promise<{ url: string; token: string }> {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, owner_id, restaurant_name, beta_zero_fee")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) throw new Error("Restaurant not found.");

  const priced = priceCart(opts.items, {
    mode: opts.taxMode,
    rate: opts.taxRate,
  });
  const locations = await listProjectLocations(opts.projectId);
  const wanted = String(opts.locationId || "").trim();
  let location =
    locations.find(
      (row) => row.id === wanted || row.source_id === wanted,
    ) || null;
  if (locations.length > 1 && !location) {
    throw new Error("Choose which location this order is for.");
  }
  if (locations.length === 1) location = locations[0];

  const fulfillment = ["pickup", "delivery", "dine_in"].includes(
    String(opts.fulfillment || ""),
  )
    ? String(opts.fulfillment)
    : "pickup";

  const token = newToken();
  const origin = publicOrigin();
  const successUrl = `${origin}/order/${token}?session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${origin}/order/${token}?cancelled=1`;

  const { data: order, error } = await admin
    .from("orders")
    .insert({
      project_id: opts.projectId,
      owner_id: project.owner_id,
      customer_name: String(opts.customerName || "").trim().slice(0, 80) || null,
      customer_phone: String(opts.customerPhone || "").trim().slice(0, 40) || null,
      fulfillment,
      status: "new",
      payment_status: "pending",
      subtotal_cents: priced.subtotalCents,
      tax_cents: priced.taxCents,
      total_cents: priced.totalCents,
      platform_fee_cents: orderPlatformFeeCents(
        priced.totalCents,
        Boolean(project.beta_zero_fee),
      ),
      notes: String(opts.notes || "").trim().slice(0, 500) || null,
      public_token: token,
      location_id: location?.id || null,
      location_name: location
        ? [location.name, location.address].filter(Boolean).join(" · ")
        : null,
      tax_mode: priced.taxMode,
      cart_snapshot: priced.lines,
    })
    .select("*")
    .single();
  if (error || !order) {
    throw new Error(error?.message || "Could not start checkout.");
  }

  try {
    await insertPendingItems(order.id, priced);
    const session = await createLineItemSession({
      ownerId: project.owner_id,
      restaurantName: project.restaurant_name || "Restaurant",
      priced,
      successUrl,
      cancelUrl,
      metadata: {
        project_id: opts.projectId,
        order_id: order.id,
        public_token: token,
      },
    });
    await admin
      .from("orders")
      .update({ stripe_checkout_session: session.sessionId })
      .eq("id", order.id);
    return { url: session.url, token };
  } catch (err) {
    await admin
      .from("orders")
      .update({ payment_status: "failed" })
      .eq("id", order.id);
    throw err;
  }
}

async function insertPendingItems(orderId: string, priced: PricedCart) {
  const admin = createAdminClient();
  await admin.from("order_items").insert(
    priced.lines.map((line) => ({
      order_id: orderId,
      name: line.name,
      quantity: line.quantity,
      unit_price_cents: line.unitPriceCents,
      modifiers: line.modifiers,
    })),
  );
}

async function createLineItemSession(opts: {
  ownerId: string;
  restaurantName: string;
  priced: PricedCart;
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}) {
  const stored = await loadRestaurantStripeSecret(opts.ownerId);
  if (!stored) {
    throw new Error("This restaurant has not connected Stripe yet.");
  }

  const form: Record<string, string> = {
    mode: "payment",
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
    client_reference_id: opts.metadata.order_id,
    "metadata[project_id]": opts.metadata.project_id,
    "metadata[order_id]": opts.metadata.order_id,
    "metadata[public_token]": opts.metadata.public_token,
    "payment_intent_data[metadata][order_id]": opts.metadata.order_id,
  };
  opts.priced.lines.forEach((line, i) => {
    const mods = line.modifiers.map((m) => m.label).filter(Boolean).join(", ");
    const name = mods ? `${line.name} (${mods})`.slice(0, 120) : line.name;
    form[`line_items[${i}][quantity]`] = String(line.quantity);
    form[`line_items[${i}][price_data][currency]`] = "usd";
    form[`line_items[${i}][price_data][unit_amount]`] = String(line.unitPriceCents);
    form[`line_items[${i}][price_data][product_data][name]`] = name;
  });
  if (opts.priced.taxCents > 0) {
    const i = opts.priced.lines.length;
    form[`line_items[${i}][quantity]`] = "1";
    form[`line_items[${i}][price_data][currency]`] = "usd";
    form[`line_items[${i}][price_data][unit_amount]`] = String(opts.priced.taxCents);
    form[`line_items[${i}][price_data][product_data][name]`] = "Sales tax";
  }

  const session = await stripePost(stored.secret, "/checkout/sessions", form);
  if (!session.ok || !session.body?.url || !session.body?.id) {
    throw new Error(
      session.body?.error?.message || "Stripe could not start checkout.",
    );
  }
  return {
    url: session.body.url as string,
    sessionId: session.body.id as string,
  };
}

export async function fulfillStripeSession(opts: {
  projectId?: string;
  sessionId: string;
  token?: string;
  orderId?: string;
}): Promise<OrderRow> {
  const admin = createAdminClient();
  let order: OrderRow | null = null;
  if (opts.token) {
    let query = admin.from("orders").select("*").eq("public_token", opts.token);
    if (opts.projectId) query = query.eq("project_id", opts.projectId);
    const { data } = await query.maybeSingle();
    order = (data as OrderRow | null) || null;
  }
  if (!order && opts.orderId) {
    let query = admin.from("orders").select("*").eq("id", opts.orderId);
    if (opts.projectId) query = query.eq("project_id", opts.projectId);
    const { data } = await query.maybeSingle();
    order = (data as OrderRow | null) || null;
  }
  if (!order) {
    let query = admin
      .from("orders")
      .select("*")
      .eq("stripe_checkout_session", opts.sessionId);
    if (opts.projectId) query = query.eq("project_id", opts.projectId);
    const { data } = await query.maybeSingle();
    order = (data as OrderRow | null) || null;
  }
  if (!order) throw new Error("Order not found.");
  if (order.payment_status === "paid") return order;

  const stored = await loadRestaurantStripeSecret(order.owner_id);
  if (!stored) throw new Error("Stripe is not connected.");

  const session = await stripeGet(
    stored.secret,
    `/checkout/sessions/${encodeURIComponent(opts.sessionId)}`,
  );
  if (!session.ok) {
    throw new Error(session.body?.error?.message || "Could not verify payment.");
  }
  const body = session.body as Record<string, unknown>;
  if (order.stripe_checkout_session && order.stripe_checkout_session !== opts.sessionId) {
    throw new Error("This payment does not match the order.");
  }
  if (body.metadata && typeof body.metadata === "object") {
    const meta = body.metadata as Record<string, string>;
    if (meta.order_id && meta.order_id !== order.id) {
      throw new Error("This payment does not match the order.");
    }
  }

  if (!stripePaid(body)) {
    const status = String(body.status || "");
    if (status === "expired") {
      await admin
        .from("orders")
        .update({ payment_status: "expired" })
        .eq("id", order.id);
      throw new Error("Checkout expired before payment.");
    }
    throw new Error("Payment is not complete yet.");
  }

  const intent =
    typeof body.payment_intent === "string"
      ? body.payment_intent
      : null;

  const { data: paid, error } = await admin
    .from("orders")
    .update({
      payment_status: "paid",
      stripe_checkout_session: opts.sessionId,
      stripe_payment_intent: intent || order.stripe_payment_intent,
      placed_at: new Date().toISOString(),
    })
    .eq("id", order.id)
    .select("*")
    .single();
  if (error || !paid) throw new Error(error?.message || "Could not record payment.");
  return paid as OrderRow;
}

export async function markCheckoutAbandoned(token: string) {
  const admin = createAdminClient();
  await admin
    .from("orders")
    .update({ payment_status: "cancelled" })
    .eq("public_token", token)
    .eq("payment_status", "pending");
}

export async function getOrderByToken(token: string): Promise<OrderPublic | null> {
  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("*")
    .eq("public_token", token)
    .maybeSingle();
  if (!order) return null;
  const row = order as OrderRow;
  const { data: items } = await admin
    .from("order_items")
    .select("name, quantity, unit_price_cents, modifiers")
    .eq("order_id", row.id);
  const { data: project } = await admin
    .from("projects")
    .select("restaurant_name")
    .eq("id", row.project_id)
    .maybeSingle();
  const { data: location } = row.location_id
    ? await admin
        .from("project_locations")
        .select("name, address")
        .eq("id", row.location_id)
        .maybeSingle()
    : { data: null };

  return {
    token: row.public_token,
    orderNumber: row.payment_status === "paid" ? row.order_number : null,
    restaurantName: project?.restaurant_name || "Restaurant",
    customerName: row.customer_name,
    fulfillment: row.fulfillment,
    status: row.payment_status === "paid" ? row.status : "awaiting_payment",
    paymentStatus: row.payment_status,
    locationName: location?.name || row.location_name,
    locationAddress: location?.address || null,
    items: ((items || []) as {
      name: string;
      quantity: number;
      unit_price_cents: number;
      modifiers: { label?: string }[] | null;
    }[]).map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPriceCents: item.unit_price_cents,
      modifiers: Array.isArray(item.modifiers)
        ? item.modifiers.map((m) => ({ label: String(m.label || "") }))
        : [],
    })),
    subtotalCents: row.subtotal_cents,
    taxCents: row.tax_cents,
    totalCents: row.total_cents,
    placedAt: row.payment_status === "paid" ? row.placed_at : null,
  };
}

const NEXT_STATUS: Record<string, string[]> = {
  new: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function nextStatuses(current: string): string[] {
  return NEXT_STATUS[current] || [];
}
