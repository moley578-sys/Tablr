'use strict';

/**
 * Cart-based tax probe for ordering platforms (OrderCounter and kin).
 *
 * Walks priced menu items one by one: add → read cart tax/subtotal → clear,
 * then derives the rate the platform itself applied. Never invents a rate
 * when the cart does not expose tax lines.
 */

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';

function createSession() {
  const jar = new Map();
  return {
    cookies() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    absorb(res) {
      for (const line of res.headers.getSetCookie?.() || []) {
        const [pair] = line.split(';');
        const i = pair.indexOf('=');
        if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
    },
  };
}

async function sessionGet(session, url, { xhr = false, referer = '' } = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Cookie: session.cookies(),
      Accept: '*/*',
      ...(xhr ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
      ...(referer ? { Referer: referer } : {}),
    },
  });
  session.absorb(res);
  return { status: res.status, body: await res.text() };
}

async function sessionPost(session, url, body, { referer = '' } = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': DEFAULT_UA,
      Cookie: session.cookies(),
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: '*/*',
      ...(referer ? { Referer: referer } : {}),
    },
    body,
  });
  session.absorb(res);
  return { status: res.status, body: await res.text() };
}

function money(text) {
  const m = String(text || '').match(/\$?\s*([\d,]+\.\d{2})/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/**
 * Pull subtotal / tax / total from cart markup or JSON payloads.
 * Platforms vary; we accept any pairing that yields a coherent rate.
 */
function parseCartMoney(payload) {
  const text = String(payload || '');
  let subtotal = null;
  let tax = null;
  let total = null;

  try {
    const json = JSON.parse(text);
    const dig = (obj, keys) => {
      for (const key of keys) {
        if (obj && obj[key] != null && obj[key] !== '') return Number(obj[key]);
      }
      return null;
    };
    if (json && typeof json === 'object') {
      subtotal = dig(json, ['Subtotal', 'subtotal', 'SubTotal', 'CartSubtotal']);
      tax = dig(json, ['Tax', 'tax', 'SalesTax', 'TaxAmount', 'TaxTotal']);
      total = dig(json, ['Total', 'total', 'GrandTotal', 'CartTotal']);
    }
  } catch {
    // HTML / fragment path below.
  }

  const label = (names) => {
    for (const name of names) {
      // Word boundaries so "Total" never fires inside "Subtotal".
      const re = new RegExp(
        `\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^$\\d]{0,40}\\$?\\s*([\\d,]+\\.\\d{2})`,
        'i',
      );
      const m = text.match(re);
      if (m) return Number(m[1].replace(/,/g, ''));
    }
    return null;
  };

  if (subtotal == null) subtotal = label(['Subtotal', 'Sub-Total', 'Sub Total']);
  if (tax == null) tax = label(['Sales Tax', 'Tax Amount', 'Tax']);
  if (total == null) total = label(['Grand Total', 'Order Total', 'Total']);

  // data-value style badges
  if (tax == null) {
    const m = text.match(/data-(?:tax|taxamount)=["']\$?([\d.]+)/i);
    if (m) tax = Number(m[1]);
  }
  if (subtotal == null) {
    const m = text.match(/data-(?:subtotal)=["']\$?([\d.]+)/i);
    if (m) subtotal = Number(m[1]);
  }

  return { subtotal, tax, total };
}

function rateFromMoney({ subtotal, tax, total }) {
  if (Number.isFinite(subtotal) && Number.isFinite(tax) && subtotal > 0 && tax >= 0) {
    return tax / subtotal;
  }
  if (Number.isFinite(total) && Number.isFinite(subtotal) && total > subtotal && subtotal > 0) {
    return (total - subtotal) / subtotal;
  }
  return null;
}

function originOf(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/**
 * Discover cart / add / clear endpoints from the page's own scripts.
 */
async function discoverCartEndpoints(session, targetUrl) {
  const origin = originOf(targetUrl);
  const shell = await sessionGet(session, targetUrl);
  const srcs = [...shell.body.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  let js = shell.body;
  for (const src of srcs.slice(0, 8)) {
    try {
      const abs = new URL(src, targetUrl).href;
      const part = await sessionGet(session, abs);
      js += `\n${part.body}`;
    } catch {
      // Bundle fetch is best-effort.
    }
  }
  const urls = [...js.matchAll(/["'](\/API\/[A-Za-z]+)["']/g)].map((m) => m[1]);
  const unique = [...new Set(urls)];
  const pick = (re) => unique.filter((u) => re.test(u));
  return {
    origin,
    add: pick(/add|cartitem|addtocart/i),
    cart: pick(/cart|getcart|loadcart/i),
    clear: pick(/clear|empty|remove/i),
    setLocation: pick(/setlocation/i),
    all: unique,
  };
}

async function ensureLocation(session, origin, locations, endpoints) {
  if (!locations || !locations.length) return;
  const setter = (endpoints.setLocation[0] && `${origin}${endpoints.setLocation[0]}`) || `${origin}/API/SetLocation`;
  const loc = locations[0];
  const id = loc.id || loc.LocationID || loc;
  await sessionPost(session, setter, `LocationID=${encodeURIComponent(id)}`, {
    referer: `${origin}/Menu`,
  });
}

/**
 * Probe tax by walking items through the platform cart.
 *
 * @param {{
 *   brand?: object,
 *   menuItems?: Array,
 *   targetUrl?: string,
 *   sampleSize?: number,
 * }} opts
 */
async function probeOrderingCartTax(opts = {}) {
  const targetUrl =
    opts.targetUrl ||
    opts.brand?.extraction?.content_source_host &&
      `https://${opts.brand.extraction.content_source_host}/Menu` ||
    '';
  if (!targetUrl) {
    return {
      mode: 'unknown',
      rate: null,
      note: 'Sales tax is calculated at checkout.',
      source: 'tax_probe',
      evidence: '',
      detail: { provider: 'cart-probe', status: 'no_target_url' },
    };
  }

  const items = (opts.menuItems || opts.brand?.menu?.flatMap?.((s) => s.items) || [])
    .filter((i) => i && i.price && money(i.price) > 0);
  if (!items.length) {
    return {
      mode: 'unknown',
      rate: null,
      note: 'Sales tax is calculated at checkout.',
      source: 'tax_probe',
      evidence: '',
      detail: { provider: 'cart-probe', status: 'no_priced_items' },
    };
  }

  const sampleSize = Math.max(1, Math.min(opts.sampleSize || 12, items.length));
  const sample = items.slice(0, sampleSize);
  const session = createSession();
  const endpoints = await discoverCartEndpoints(session, targetUrl);
  const origin = endpoints.origin || originOf(targetUrl);
  const locations = opts.brand?.extraction?.menu_locations || opts.brand?.brand_entities?.locations || [];
  await ensureLocation(session, origin, locations, endpoints);

  const observations = [];
  for (const item of sample) {
    const price = money(item.price);
    if (!price) continue;

    // Clear between items so each tax observation is independent.
    for (const clearPath of endpoints.clear.slice(0, 2)) {
      try {
        await sessionPost(session, `${origin}${clearPath}`, '', { referer: `${origin}/Menu` });
      } catch {
        // Not every platform exposes a clear endpoint.
      }
    }

    let added = false;
    const detailHref = item.detail_href || item.detailHref || '';
    if (detailHref) {
      // Opening the modal often registers the item id the add endpoint needs.
      try {
        await sessionGet(session, new URL(detailHref, origin).href, {
          xhr: true,
          referer: `${origin}/Menu`,
        });
      } catch {
        // Continue — some carts only need the button id.
      }
    }

    for (const addPath of endpoints.add.slice(0, 3)) {
      const bodies = [
        `MenuButtonID=${encodeURIComponent(item.button_id || '')}&Qty=1`,
        `id=${encodeURIComponent(item.button_id || '')}&qty=1`,
        `ItemID=${encodeURIComponent(item.button_id || '')}&Quantity=1`,
      ];
      for (const body of bodies) {
        try {
          const reply = await sessionPost(session, `${origin}${addPath}`, body, {
            referer: `${origin}/Menu`,
          });
          if (/success|true|cart/i.test(reply.body)) {
            added = true;
            break;
          }
        } catch {
          // Try next shape.
        }
      }
      if (added) break;
    }

    // Always read the cart page — some platforms add via cookie/session side effects.
    let cartBody = '';
    const cartPaths = endpoints.cart.length
      ? endpoints.cart
      : ['/Cart', '/Cart/AjaxCart', '/API/GetCart'];
    for (const path of cartPaths.slice(0, 3)) {
      try {
        const cart = await sessionGet(session, `${origin}${path}`, {
          xhr: true,
          referer: `${origin}/Menu`,
        });
        if (cart.body && cart.body.length > 40) {
          cartBody = cart.body;
          break;
        }
      } catch {
        // Next path.
      }
    }

    const moneyLines = parseCartMoney(cartBody);
    const rate = rateFromMoney(moneyLines);
    observations.push({
      name: item.name,
      price,
      added,
      ...moneyLines,
      rate,
    });
  }

  const usable = observations.filter(
    (o) => Number.isFinite(o.rate) && o.rate >= 0 && o.rate <= 0.15,
  );
  if (!usable.length) {
    return {
      mode: 'unknown',
      rate: null,
      note: 'Sales tax is calculated at checkout.',
      source: 'tax_probe',
      evidence: '',
      detail: {
        provider: 'cart-probe',
        status: 'no_tax_lines',
        endpoints,
        observations: observations.slice(0, 8),
      },
    };
  }

  // Median rate across items — one outlier must not set policy for the venue.
  const rates = usable.map((o) => o.rate).sort((a, b) => a - b);
  const median = rates[Math.floor(rates.length / 2)];
  const rounded = Math.round(median * 10000) / 10000;
  const percent = (rounded * 100).toFixed(rounded * 100 % 1 ? 2 : 0);

  return {
    mode: 'exclusive',
    rate: rounded,
    note: `Sales tax (${percent}%) is added at checkout.`,
    source: 'tax_probe',
    evidence: `cart-probe median across ${usable.length} items`,
    detail: {
      provider: 'cart-probe',
      status: 'ok',
      sample_size: sample.length,
      usable: usable.length,
      rates,
      observations: usable.slice(0, 8),
    },
  };
}

module.exports = {
  probeOrderingCartTax,
  parseCartMoney,
  rateFromMoney,
  parseCartMoneyForTest: parseCartMoney,
};
