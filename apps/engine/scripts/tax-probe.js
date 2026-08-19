'use strict';

/**
 * Tax probe — pluggable providers that learn a venue's tax rate from
 * evidence, never from invention.
 *
 * Providers
 * ---------
 * stub        never probes; returns null (default)
 * cart-probe  adds each priced item to the ordering platform's cart and
 *             reads the tax line the platform itself computes
 * gemini      reserved — wire a separate key later (not the site's Gemini)
 *
 * Enable with TAX_PROBE_PROVIDER=cart-probe (or gemini once configured).
 * Results are written to brand.tax so resolveTaxPolicy can apply them.
 */

const PROVIDERS = Object.create(null);

function registerTaxProbeProvider(name, fn) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('tax probe provider needs a name');
  }
  if (typeof fn !== 'function') {
    throw new Error('tax probe provider needs a function');
  }
  PROVIDERS[name.trim().toLowerCase()] = fn;
}

function listTaxProbeProviders() {
  return Object.keys(PROVIDERS);
}

/**
 * @typedef {object} TaxProbeResult
 * @property {'exclusive'|'inclusive'|'unknown'} mode
 * @property {number|null} rate
 * @property {string} note
 * @property {string} source
 * @property {string} evidence
 * @property {object=} detail
 */

/**
 * Run the configured provider against a venue.
 * @param {{
 *   brand?: object,
 *   menuItems?: Array<{name:string, price:string|number, detail_href?:string}>,
 *   targetUrl?: string,
 *   provider?: string,
 *   env?: NodeJS.ProcessEnv,
 * }} opts
 * @returns {Promise<TaxProbeResult|null>}
 */
async function probeVenueTax(opts = {}) {
  const env = opts.env || process.env;
  const name = String(opts.provider || env.TAX_PROBE_PROVIDER || 'stub')
    .trim()
    .toLowerCase();
  const provider = PROVIDERS[name];
  if (!provider) {
    return {
      mode: 'unknown',
      rate: null,
      note: `Tax probe provider "${name}" is not registered.`,
      source: 'tax_probe',
      evidence: '',
      detail: { provider: name, status: 'missing' },
    };
  }
  try {
    const result = await provider(opts);
    if (!result || typeof result !== 'object') return null;
    return result;
  } catch (err) {
    return {
      mode: 'unknown',
      rate: null,
      note: 'Sales tax is calculated at checkout.',
      source: 'tax_probe',
      evidence: '',
      detail: {
        provider: name,
        status: 'error',
        error: err && err.message ? err.message : String(err),
      },
    };
  }
}

// --- stub: default, does nothing -------------------------------------------
registerTaxProbeProvider('stub', async () => null);

// --- gemini: reserved for a separate key -----------------------------------
registerTaxProbeProvider('gemini', async (opts = {}) => {
  const { probeGeminiApiKey } = require('./probe-keys');
  const key = probeGeminiApiKey(opts.env || process.env);
  if (!key) {
    return {
      mode: 'unknown',
      rate: null,
      note: 'Sales tax is calculated at checkout.',
      source: 'tax_probe',
      evidence: '',
      detail: {
        provider: 'gemini',
        status: 'not_configured',
        hint: 'Set PROBE_GEMINI_API_KEY (or TAX_PROBE_GEMINI_API_KEY) to enable the tax-probe Gemini lane.',
      },
    };
  }
  // Wired later — keep the surface stable so extractors can call it today.
  return {
    mode: 'unknown',
    rate: null,
    note: 'Sales tax is calculated at checkout.',
    source: 'tax_probe',
    evidence: '',
    detail: {
      provider: 'gemini',
      status: 'not_implemented',
      hint: 'Provider registered; implementation lands with the dedicated probe key.',
    },
  };
});

// --- cart-probe: ordering-platform cart inspection -------------------------
registerTaxProbeProvider('cart-probe', async (opts) => {
  const { probeOrderingCartTax } = require('./tax-probe-cart');
  return probeOrderingCartTax(opts);
});

module.exports = {
  probeVenueTax,
  registerTaxProbeProvider,
  listTaxProbeProviders,
};
