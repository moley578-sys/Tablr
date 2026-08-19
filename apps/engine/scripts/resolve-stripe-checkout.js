#!/usr/bin/env node
/**
 * Resolve Stripe test checkout URL for static sites.
 * Uses STRIPE_PAYMENT_LINK / STRIPE_CHECKOUT_URL when set,
 * otherwise lists or creates a test Payment Link via STRIPE_SECRET_KEY.
 */
const fs = require('fs');
const path = require('path');

const ENGINE_ROOT = path.resolve(__dirname, '..');

try {
  require('dotenv').config({
    path: path.join(ENGINE_ROOT, '.env'),
    quiet: true,
  });
} catch (_) {
  /* optional */
}

const direct =
  process.env.STRIPE_PAYMENT_LINK ||
  process.env.STRIPE_CHECKOUT_URL ||
  '';
if (direct) {
  process.stdout.write(direct);
  process.exit(0);
}

const secret = (process.env.STRIPE_SECRET_KEY || '').trim();
if (!secret) process.exit(1);

async function stripeRequest(pathname, method = 'GET', form = null) {
  const body = form ? new URLSearchParams(form).toString() : null;
  const res = await fetch(`https://api.stripe.com/v1${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || res.statusText);
  return data;
}

async function main() {
  const list = await stripeRequest('/payment_links?limit=10&active=true');
  const existing = (list.data || []).find((pl) => pl.url && pl.active);
  if (existing?.url) {
    process.stdout.write(existing.url);
    return;
  }

  const created = await stripeRequest('/payment_links', 'POST', {
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][product_data][name]': 'Tablr Order',
    'line_items[0][price_data][unit_amount]': '2500',
    'line_items[0][quantity]': '1',
    'after_completion[type]': 'hosted_confirmation',
  });
  if (created.url) process.stdout.write(created.url);
}

main().catch(() => process.exit(1));
