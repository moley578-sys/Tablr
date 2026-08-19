#!/usr/bin/env node
'use strict';

/**
 * Regenerate and strictly verify existing test-matrix fixtures without
 * re-scraping remote sites. Useful for renderer and quality-gate changes.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'jobs', 'test-matrix');
const requested = process.argv.slice(2);
const fixtures = fs
  .readdirSync(BASE, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((id) => !requested.length || requested.includes(id))
  .filter((id) => fs.existsSync(path.join(BASE, id, 'brand_colors.json')));

// This is a regression harness, so it must be reproducible. Leaving the API
// keys in scope made every verdict depend on model availability and mood: the
// same unchanged fixture could pass or fail between runs. Model review belongs
// in real builds; fixtures assert the deterministic engine only.
const HERMETIC_ENV = { ...process.env, GEMINI_API_KEY: '', GOOGLE_API_KEY: '' };

const results = [];
for (const id of fixtures) {
  const cwd = path.join(BASE, id);
  process.stdout.write(`→ ${id} ... `);
  const generated = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'generate.js')], {
    cwd,
    encoding: 'utf8',
    env: HERMETIC_ENV,
  });
  if (generated.status !== 0) {
    console.log('GENERATE FAIL');
    results.push({ id, passed: false, stage: 'generate' });
    continue;
  }
  const gated = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'quality-gate.js'), '--json', '--strict'],
    { cwd, encoding: 'utf8', env: HERMETIC_ENV },
  );
  let report = {};
  try {
    report = JSON.parse((gated.stdout || '').trim().split(/\r?\n/).pop());
  } catch {
    report = {};
  }
  const manifestPath = path.join(cwd, 'dist', 'build-manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : {};
  const passed = gated.status === 0 && report.passed === true;
  console.log(
    `${passed ? 'PASS' : 'FAIL'} (${manifest.menu_mode || 'unknown'}, ${report.metrics?.menu_images || 0} dish photos)`,
  );
  results.push({
    id,
    passed,
    stage: 'gate',
    menu_mode: manifest.menu_mode,
    dish_photos: report.metrics?.menu_images || 0,
    critical: report.critical || [],
  });
}

const failed = results.filter((result) => !result.passed);
console.log(`\nFixture verification: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  failed.forEach((result) => console.error(`  ✗ ${result.id}: ${result.critical.join('; ') || result.stage}`));
  process.exit(1);
}
