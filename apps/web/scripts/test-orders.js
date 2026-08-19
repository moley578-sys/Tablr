#!/usr/bin/env node
"use strict";

/**
 * Checkout + POS + multi-location checks (no live Stripe/Supabase required).
 * Run: node apps/web/scripts/test-orders.js
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createHmac, timingSafeEqual } = require("crypto");

const webRoot = path.join(__dirname, "..");
const src = (rel) => path.join(webRoot, "src", rel);
const engine = path.join(webRoot, "..", "..", "Web-design-main");

function priceCart(rawLines, tax) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new Error("Add items before checking out.");
  }
  const lines = rawLines.map((raw) => {
    const name = String(raw.name || "").trim();
    const quantity = Math.round(Number(raw.qty ?? raw.quantity) || 0);
    if (!name) throw new Error("missing name");
    if (quantity < 1) throw new Error("Invalid quantity");
    const unitPriceCents = Math.round(Number(raw.price ?? raw.unitPrice) * 100);
    if (unitPriceCents < 50 || unitPriceCents > 50000) {
      throw new Error(`Price for ${name} is not valid.`);
    }
    return { name, quantity, unitPriceCents };
  });
  const subtotalCents = lines.reduce(
    (sum, line) => sum + line.unitPriceCents * line.quantity,
    0,
  );
  const modeRaw = String(tax.mode || "unknown").toLowerCase();
  const parsedRate = Number(tax.rate);
  const taxRate =
    modeRaw === "exclusive" && parsedRate > 0 && parsedRate <= 0.15 ? parsedRate : 0;
  const taxCents = modeRaw === "exclusive" && taxRate ? Math.round(subtotalCents * taxRate) : 0;
  const totalCents = subtotalCents + taxCents;
  if (totalCents < 50) throw new Error("Cart total is too small to check out.");
  return { lines, subtotalCents, taxCents, totalCents };
}

function throws(fn, re) {
  let err;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, "expected error");
  if (re) assert.match(err.message, re);
}

function slugKey(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function sourceKey(rec, fallback, index) {
  const sourceId =
    rec && typeof rec.source_id === "string" ? rec.source_id.trim() : "";
  if (sourceId) return sourceId;
  const rawId = rec && rec.id != null ? String(rec.id).trim() : "";
  if (rawId) {
    if (/^(ext-|addr-|html-)/.test(rawId)) return rawId;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)) {
      return rawId;
    }
    return `ext-${rawId}`;
  }
  return `addr-${slugKey(fallback) || index}`;
}

function asAddress(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  if (typeof entry !== "object") return "";
  return String(entry.address || entry.formatted || "").trim();
}

function normalizeLocationInputs(raw) {
  const out = [];
  const seen = new Set();
  raw.forEach((entry, index) => {
    const rec = entry && typeof entry === "object" ? entry : null;
    const address = asAddress(entry);
    const name = rec ? String(rec.name || "").trim() : "";
    if (!address && !name) return;
    const source = sourceKey(rec, address || name, index);
    const key = (address || name)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join(" ");
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({
      source_id: source,
      name: name || address.split(",")[0] || `Location ${index + 1}`,
      address,
    });
  });
  return out;
}

function verifyStripeSignature(payload, header, secret) {
  const parts = header.split(",").map((p) => p.trim());
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2);
  const signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!timestamp || !signatures.length) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(Number(timestamp)) || age > 60 * 5) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  return signatures.some((sig) => {
    try {
      const a = Buffer.from(expected, "hex");
      const b = Buffer.from(sig, "hex");
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  });
}

const taco = { name: "Taco Asada", qty: 2, price: 4.19 };
const priced = priceCart([taco], { mode: "unknown", rate: 0 });
assert.equal(priced.subtotalCents, 838);
assert.equal(priced.taxCents, 0);
const taxed = priceCart([taco], { mode: "exclusive", rate: 0.06 });
assert.equal(taxed.taxCents, Math.round(838 * 0.06));
throws(() => priceCart([], {}), /Add items/);
throws(() => priceCart([{ name: "X", qty: 1, price: 0.1 }], {}), /not valid/);
assert.equal(
  priceCart([{ name: "X", qty: 1, price: 4.19 }], { mode: "exclusive", rate: 0.5 }).taxCents,
  0,
);

const caporal = normalizeLocationInputs([
  { id: 285, name: "Burton", address: "1260 Burton St SW, Wyoming, MI 49509" },
  { id: 412, name: "Burlingame", address: "2930 Burlingame Ave SW, Wyoming, MI 49509" },
]);
assert.equal(caporal.length, 2);
assert.equal(caporal[0].source_id, "ext-285");
assert.equal(caporal[1].source_id, "ext-412");
assert.match(caporal[0].address, /1260 Burton/);
assert.match(caporal[1].address, /2930 Burlingame/);
assert.equal(
  normalizeLocationInputs([{ id: "ext-285", name: "Burton", address: "1260 Burton St SW" }])[0]
    .source_id,
  "ext-285",
);
assert.equal(
  normalizeLocationInputs([
    { source_id: "ext-285", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", name: "Burton", address: "1260 Burton St SW" },
  ])[0].source_id,
  "ext-285",
);

const htmlAttr =
  '[{&quot;id&quot;:&quot;ext-285&quot;,&quot;name&quot;:&quot;Burton&quot;,&quot;address&quot;:&quot;1260 Burton St SW&quot;},{&quot;id&quot;:&quot;ext-412&quot;,&quot;name&quot;:&quot;Burlingame&quot;,&quot;address&quot;:&quot;2930 Burlingame Ave SW&quot;}]';
const htmlLocations = normalizeLocationInputs(JSON.parse(htmlAttr.replace(/&quot;/g, '"')));
assert.equal(htmlLocations.length, 2);
assert.equal(htmlLocations[0].source_id, "ext-285");

const cartTs = fs.readFileSync(src("lib/orders/cart.ts"), "utf8");
assert.match(cartTs, /MIN_UNIT = 50/);
assert.match(cartTs, /unitPriceCents/);
assert.doesNotMatch(cartTs, /clientTotal|cents\s*=/);

const checkoutRoute = fs.readFileSync(
  src("app/api/projects/[id]/checkout/route.ts"),
  "utf8",
);
assert.match(checkoutRoute, /export async function POST/);
assert.match(checkoutRoute, /createPendingCheckout/);
assert.doesNotMatch(checkoutRoute, /searchParams.get\("cents"\)/);
assert.match(checkoutRoute, /status: 405/);

const fulfill = fs.readFileSync(src("lib/orders/fulfill.ts"), "utf8");
assert.match(fulfill, /payment_status: "pending"/);
assert.match(fulfill, /payment_status: "paid"/);
assert.match(fulfill, /Choose which location/);
assert.match(fulfill, /row\.source_id === wanted/);
assert.match(fulfill, /\/order\/\$\{token\}\?session_id=/);

const webhook = fs.readFileSync(
  src("app/api/webhooks/stripe/[projectId]/route.ts"),
  "utf8",
);
assert.match(webhook, /verifyStripeSignature/);
assert.match(webhook, /checkout.session.completed/);
assert.match(webhook, /orderId/);

const payload = '{"id":"evt_1"}';
const secret = "whsec_testsecret";
const t = String(Math.floor(Date.now() / 1000));
const v1 = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
assert.equal(verifyStripeSignature(payload, `t=${t},v1=${v1}`, secret), true);
assert.equal(verifyStripeSignature(payload, `t=${t},v1=${"ab".repeat(32)}`, secret), false);
assert.match(fs.readFileSync(src("lib/stripe/signature.ts"), "utf8"), /timingSafeEqual/);

const loc = fs.readFileSync(src("lib/orders/locations.ts"), "utf8");
assert.match(loc, /normalizeLocationInputs/);
assert.match(loc, /parseLocationsFromHtml/);
assert.match(loc, /readLocationsFromStoredPreview/);
assert.match(loc, /source_id: loc\.source_id/);

const cartJs = fs.readFileSync(
  path.join(engine, "templates", "master-site", "cart.js"),
  "utf8",
);
const bundledCart = fs.readFileSync(src("ordering/cart.js"), "utf8");
assert.equal(cartJs, bundledCart);
assert.match(cartJs, /method: 'POST'/);
assert.match(cartJs, /locationId/);
assert.match(cartJs, /locationKey/);
assert.match(cartJs, /Choose a location/);
assert.doesNotMatch(cartJs, /searchParams.set\('cents'/);

const cartScript = fs.readFileSync(src("ordering/cart-script.ts"), "utf8");
assert.match(cartScript, /export const CART_JS/);
assert.match(cartScript, /locationKey/);

const generate = fs.readFileSync(path.join(engine, "scripts", "generate.js"), "utf8");
assert.match(generate, /venueLocationRecords/);
assert.match(generate, /id: sourceId, source_id: sourceId/);
assert.match(generate, /locations\.json/);
assert.match(generate, /checkoutModeFor/);
assert.match(generate, /TABLR_CHECKOUT_URL/);
assert.match(generate, /isRestaurantCheckoutUrl/);
assert.match(generate, /return 'unavailable'/);
assert.match(generate, /return 'stripe'/);

const startBuild = fs.readFileSync(src("lib/engine/start-build.ts"), "utf8");
assert.match(startBuild, /TABLR_CHECKOUT_URL/);
assert.match(startBuild, /delete env.STRIPE_PAYMENT_LINK/);
assert.match(startBuild, /delete env.BUSINESS_NAME/);

const surface = fs.readFileSync(src("lib/orders/surface.ts"), "utf8");
assert.match(surface, /patchStoredPreview/);
assert.match(surface, /checkout-mode/);
assert.match(surface, /site-artifacts/);
assert.match(surface, /CART_JS/);
assert.match(surface, /locations\.json/);

const pos = fs.readFileSync(src("app/dashboard/orders-panel.tsx"), "utf8");
assert.match(pos, /All locations/);
assert.match(pos, /paid orders only/);

const ordersGet = fs.readFileSync(src("app/api/projects/[id]/orders/route.ts"), "utf8");
assert.match(ordersGet, /payment_status", "paid"/);

const ordersPost = fs.readFileSync(
  src("app/api/projects/[id]/orders/[orderId]/route.ts"),
  "utf8",
);
assert.match(ordersPost, /payment_status !== "paid"/);
assert.match(ordersPost, /nextStatuses/);

const dashboard = fs.readFileSync(src("app/dashboard/page.tsx"), "utf8");
assert.match(dashboard, /OrdersPanel/);
assert.match(dashboard, /payment_status", "paid"/);

const guest = fs.readFileSync(src("app/order/[token]/page.tsx"), "utf8");
assert.match(guest, /fulfillStripeSession/);
assert.match(guest, /Pickup:/);

const guestApi = fs.readFileSync(src("app/api/orders/[token]/route.ts"), "utf8");
assert.match(guestApi, /getOrderByToken/);

const middleware = fs.readFileSync(src("lib/supabase/middleware.ts"), "utf8");
assert.match(middleware, /!path\.startsWith\("\/order"\)/);

const restaurant = fs.readFileSync(src("lib/stripe/restaurant.ts"), "utf8");
assert.match(restaurant, /POST cart lines/);
assert.doesNotMatch(restaurant, /line_items\[0\]\[price_data\]\[unit_amount\]/);
assert.match(restaurant, /ensureRestaurantWebhook/);
assert.match(restaurant, /publishRestaurantOrdering/);
assert.match(restaurant, /sk_test_/);

const migration = fs.readFileSync(
  path.join(webRoot, "..", "..", "supabase", "migrations", "20260818000100_orders_locations_payments.sql"),
  "utf8",
);
assert.match(migration, /project_locations/);
assert.match(migration, /payment_status/);
assert.match(migration, /public_token/);

const base = fs.readFileSync(
  path.join(engine, "templates", "master-site", "base.html"),
  "utf8",
);
assert.match(base, /data-cart-location/);
assert.match(base, /data-locations="\{\{LOCATIONS_JSON\}\}"/);

console.log("order checks: ok");
