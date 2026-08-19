#!/usr/bin/env node
'use strict';

/**
 * Standalone UX polish probe.
 *
 *   UX_PROBE_PROVIDER=stub node scripts/run-ux-probe.js [jobDir]
 *   UX_PROBE_PROVIDER=gemini node scripts/run-ux-probe.js
 *
 * Uses PROBE_GEMINI_API_KEY (shared with the tax probe), never GEMINI_API_KEY.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { probeUxExperience, listUxProbeProviders } = require('./ux-probe');
const { probeGeminiApiKey } = require('./probe-keys');

async function main() {
  const root = path.resolve(process.argv[2] || process.cwd());
  const provider = process.env.UX_PROBE_PROVIDER || 'stub';
  console.log(`providers: ${listUxProbeProviders().join(', ')}`);
  console.log(`provider:  ${provider}`);
  console.log(`probe key: ${probeGeminiApiKey() ? 'set' : 'not set'}`);
  console.log(`root:      ${root}`);

  const result = await probeUxExperience({ root, provider });
  console.log(JSON.stringify(result, null, 2));
  if (result.status === 'error' || result.status === 'missing') process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
