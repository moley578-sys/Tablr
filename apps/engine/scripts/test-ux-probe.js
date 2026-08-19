#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  applyDeterministicUxPolish,
  listUxProbeProviders,
  probeUxExperience,
} = require('./ux-probe');
const { probeGeminiApiKey } = require('./probe-keys');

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

function makeTempJob() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux-probe-'));
  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(distDir);
  fs.writeFileSync(
    path.join(dir, 'brand_colors.json'),
    JSON.stringify({ brand_entities: { name: 'Tacos El Caporal' } }),
  );
  for (const page of ['index.html', 'menu.html', 'about.html', 'contact.html']) {
    fs.writeFileSync(path.join(distDir, page), '<html><body></html>');
  }
  return { root: dir, distDir };
}

async function main() {
  console.log('UX polish probe fixtures\n');

  await check('providers include stub and gemini', () => {
    const names = listUxProbeProviders();
    assert.ok(names.includes('stub'));
    assert.ok(names.includes('gemini'));
  });

  await check('shared probe key helper ignores site GEMINI_API_KEY', () => {
    const key = probeGeminiApiKey({
      GEMINI_API_KEY: 'site-key-must-not-win',
      PROBE_GEMINI_API_KEY: '',
      TAX_PROBE_GEMINI_API_KEY: '',
      UX_PROBE_GEMINI_API_KEY: '',
    });
    assert.strictEqual(key, '');
  });

  await check('shared probe key prefers PROBE_GEMINI_API_KEY', () => {
    const key = probeGeminiApiKey({
      GEMINI_API_KEY: 'site-key',
      PROBE_GEMINI_API_KEY: 'probe-key',
      TAX_PROBE_GEMINI_API_KEY: 'tax-alias',
    });
    assert.strictEqual(key, 'probe-key');
  });

  await check('security verification chrome is stripped', () => {
    const files = new Map([
      [
        'index.html',
        '<main><p class="lede">Performing security verification</p><p>Real venue copy about tacos.</p></main>',
      ],
    ]);
    const result = applyDeterministicUxPolish(files, {
      brand_entities: { name: 'Tacos El Caporal' },
    });
    assert.ok(!/performing security verification/i.test(result.files.get('index.html')));
    assert.ok(result.fixes.length >= 1);
  });

  await check('refuses to delete the About section\'s only copy', () => {
    const { applyOps } = require('./ux-probe');
    const about = `<section class="about-hero"><div class="about-copy">
      <header><h2>Tacos El Caporal</h2></header>
      <div class="ui-section-head-aside"><p class="ui-section-lede">A Wyoming kitchen serving tacos and burritos made to order.</p></div>
    </div></section>`;
    const files = new Map([['about.html', about]]);
    const result = applyOps(files, [
      {
        op: 'replace',
        file: 'about.html',
        find: '<div class="ui-section-head-aside"><p class="ui-section-lede">A Wyoming kitchen serving tacos and burritos made to order.</p></div>',
        replace: '',
      },
    ]);
    assert.ok(result.rejected.length >= 1);
    assert.match(result.files.get('about.html'), /Wyoming kitchen/);
  });

  await check('gemini provider stays inert without probe key', async () => {
    const { root, distDir } = makeTempJob();
    const result = await probeUxExperience({
      provider: 'gemini',
      write: false,
      root,
      distDir,
      env: {
        PROBE_GEMINI_API_KEY: '',
        TAX_PROBE_GEMINI_API_KEY: '',
        UX_PROBE_GEMINI_API_KEY: '',
        GEMINI_API_KEY: 'must-not-be-used',
      },
    });
    assert.strictEqual(result.gemini.status, 'not_configured');
  });

  await check('stub provider writes report when requested', async () => {
    const { root, distDir } = makeTempJob();
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      '<p>Performing security verification</p><p>Welcome.</p>',
    );
    const result = await probeUxExperience({ provider: 'stub', root, distDir, write: true });
    assert.strictEqual(result.status, 'ok');
    assert.ok(result.fixes.length >= 1);
    assert.ok(fs.existsSync(path.join(distDir, 'ux-probe.json')));
    assert.ok(!/security verification/i.test(fs.readFileSync(path.join(distDir, 'index.html'), 'utf8')));
  });

  console.log(`\n${passed} checks passed`);
}

main();
