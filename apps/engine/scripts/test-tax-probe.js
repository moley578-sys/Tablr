#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { probeVenueTax, listTaxProbeProviders } = require('./tax-probe');
const { parseCartMoney, rateFromMoney } = require('./tax-probe-cart');

let passed = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✓ ${name}`);
    })
    .catch((err) => {
      console.error(`  ✗ ${name}: ${err.message}`);
      process.exitCode = 1;
    });
}

async function main() {
  console.log('Tax probe fixtures\n');

  await check('providers are registered without calling current API keys', () => {
    const names = listTaxProbeProviders();
    assert.ok(names.includes('stub'));
    assert.ok(names.includes('cart-probe'));
    assert.ok(names.includes('gemini'));
  });

  await check('stub provider returns null', async () => {
    const result = await probeVenueTax({ provider: 'stub' });
    assert.strictEqual(result, null);
  });

  await check('gemini provider stays inert without probe key', async () => {
    const result = await probeVenueTax({
      provider: 'gemini',
      env: {
        PROBE_GEMINI_API_KEY: '',
        TAX_PROBE_GEMINI_API_KEY: '',
        UX_PROBE_GEMINI_API_KEY: '',
        GEMINI_API_KEY: 'must-not-be-used',
      },
    });
    assert.strictEqual(result.detail.status, 'not_configured');
    assert.strictEqual(result.rate, null);
  });

  await check('cart money parser reads HTML tax lines', () => {
    const money = parseCartMoney(
      '<div>Subtotal $10.00</div><div>Sales Tax $0.60</div><div>Total $10.60</div>',
    );
    assert.strictEqual(money.subtotal, 10);
    assert.strictEqual(money.tax, 0.6);
    assert.strictEqual(money.total, 10.6);
    assert.strictEqual(rateFromMoney(money), 0.06);
  });

  await check('cart money parser reads JSON payloads', () => {
    const money = parseCartMoney(JSON.stringify({ Subtotal: 8, Tax: 0.48, Total: 8.48 }));
    assert.strictEqual(rateFromMoney(money), 0.06);
  });

  await check('implausible rates are not produced from empty carts', () => {
    assert.strictEqual(rateFromMoney({ subtotal: null, tax: null, total: null }), null);
  });

  console.log(`\n${passed} checks passed`);
}

main();
