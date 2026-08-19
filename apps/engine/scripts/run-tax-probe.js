#!/usr/bin/env node
'use strict';

/**
 * Standalone tax probe.
 *
 *   TAX_PROBE_PROVIDER=cart-probe node scripts/run-tax-probe.js [brand_colors.json]
 *
 * Writes brand.tax when the provider returns a usable rate. Default provider
 * is stub (no-op). Gemini lane waits on TAX_PROBE_GEMINI_API_KEY.
 */

const fs = require('fs');
const path = require('path');
const { probeVenueTax, listTaxProbeProviders } = require('./tax-probe');

async function main() {
  const brandPath = path.resolve(process.argv[2] || 'brand_colors.json');
  if (!fs.existsSync(brandPath)) {
    console.error(`No brand file at ${brandPath}`);
    process.exit(1);
  }
  const brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));
  const menuItems = [];
  for (const section of brand.menu || brand.brand_entities?.menu || []) {
    for (const item of section.items || []) {
      menuItems.push({ ...item, category: section.category });
    }
  }
  const host = brand.extraction?.content_source_host || brand.requested_domain || '';
  const targetUrl = host
    ? `https://${String(host).replace(/^https?:\/\//, '')}/Menu`
    : '';

  console.log(`providers: ${listTaxProbeProviders().join(', ')}`);
  console.log(`provider:  ${process.env.TAX_PROBE_PROVIDER || 'stub'}`);
  console.log(`items:     ${menuItems.length}`);
  console.log(`target:    ${targetUrl || '(none)'}`);

  const result = await probeVenueTax({ brand, menuItems, targetUrl });
  if (!result) {
    console.log('probe returned nothing');
    process.exit(0);
  }
  console.log(JSON.stringify(result, null, 2));

  if (result.mode === 'exclusive' && result.rate) {
    brand.tax = {
      mode: result.mode,
      rate: result.rate,
      note: result.note,
      evidence: result.evidence,
      source: result.source,
    };
    fs.writeFileSync(brandPath, JSON.stringify(brand, null, 2));
    console.log(`wrote tax rate ${(result.rate * 100).toFixed(2)}% into ${brandPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
