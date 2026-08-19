#!/usr/bin/env node
/**
 * Adversarial tests for the self-critique loop.
 *
 * The gate had extensive checks but nothing ever verified that it *rejects*
 * anything. A build with an @font-face rule in its hero lede scored 100/100
 * and shipped, and no test noticed, because every test only asserted that good
 * fixtures pass. These tests do the opposite: seed a known defect into a real
 * build and assert the loop refuses it.
 *
 * Each case must fail. A case that passes means the gate has a blind spot.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(ROOT, 'jobs', 'test-matrix');

function pickFixture() {
  const candidates = fs
    .readdirSync(FIXTURES, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((id) => fs.existsSync(path.join(FIXTURES, id, 'dist', 'index.html')))
    .sort((a, b) => {
      const aMenu = fs.readFileSync(path.join(FIXTURES, a, 'dist', 'menu.html'), 'utf8');
      const bMenu = fs.readFileSync(path.join(FIXTURES, b, 'dist', 'menu.html'), 'utf8');
      return Number(/data-item-price-display=/.test(bMenu)) -
        Number(/data-item-price-display=/.test(aMenu));
    });
  if (!candidates.length) {
    console.error('[test-quality-gate] No built fixture available. Run verify:fixtures first.');
    process.exit(1);
  }
  return path.join(FIXTURES, candidates[0]);
}

function stageCopy(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablr-gate-'));
  fs.cpSync(source, dir, { recursive: true });
  return dir;
}

function runStage(script, cwd, args = []) {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], {
    cwd,
    encoding: 'utf8',
    // The model layer is rate-limited and irrelevant here: these defects must
    // be caught deterministically, with or without an API key.
    env: { ...process.env, GEMINI_API_KEY: '', GOOGLE_API_KEY: '' },
  });
  return { status: res.status, out: `${res.stdout || ''}${res.stderr || ''}` };
}

/**
 * Each case corrupts index.html the way a real extraction bug would, by
 * replacing the hero lede rather than appending markup, so the defect sits in
 * genuine body copy.
 */
const CASES = [
  {
    name: 'CSS @font-face harvested into hero copy',
    corrupt: (html) =>
      injectIntoCopy(
        html,
        "@font-face { font-family: 'Brand'; src: url('/f.woff2') format('woff2'); }",
      ),
  },
  {
    name: 'JavaScript variable harvested into copy',
    corrupt: (html) => injectIntoCopy(html, 'var STATIC_BASE = "https://cdn.example.com/assets";'),
  },
  {
    name: 'CSS media query harvested into copy',
    corrupt: (html) => injectIntoCopy(html, '@media (max-width: 768px) { .hero { padding: 0; } }'),
  },
  {
    name: 'Unresolved template token',
    corrupt: (html) => injectIntoCopy(html, 'Welcome to {{BUSINESS_NAME}}'),
  },
  {
    name: 'Placeholder copy left in build',
    corrupt: (html) => injectIntoCopy(html, 'Next-Generation Digital Excellence'),
    stage: 'critique.js',
  },
];

// Replace the text of the first substantive <p> so the defect lands in prose.
function injectIntoCopy(html, payload) {
  let done = false;
  return html.replace(/<p([^>]*)>([\s\S]{12,400}?)<\/p>/i, (m, attrs) => {
    if (done) return m;
    done = true;
    return `<p${attrs}>${payload}</p>`;
  });
}

const fixture = pickFixture();
console.log(`[test-quality-gate] fixture: ${path.basename(fixture)}`);

let failures = 0;

// Control: the untouched build must pass, otherwise every result below is noise.
{
  const dir = stageCopy(fixture);
  const gate = runStage('quality-gate.js', dir, ['--json']);
  if (gate.status !== 0) {
    console.error('  ✗ control: clean fixture was rejected — gate is producing false positives');
    console.error(`    ${(gate.out.match(/CRITICAL: .*/g) || []).slice(0, 3).join('\n    ')}`);
    failures += 1;
  } else {
    console.log('  ✓ control: clean fixture passes');
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

for (const testCase of CASES) {
  const dir = stageCopy(fixture);
  const indexPath = path.join(dir, 'dist', 'index.html');
  const original = fs.readFileSync(indexPath, 'utf8');
  const corrupted = testCase.corrupt(original);

  if (corrupted === original) {
    console.error(`  ✗ ${testCase.name}: could not seed defect (fixture shape changed)`);
    failures += 1;
    fs.rmSync(dir, { recursive: true, force: true });
    continue;
  }
  fs.writeFileSync(indexPath, corrupted);

  const stage = testCase.stage || 'quality-gate.js';
  const result = runStage(stage, dir, stage === 'quality-gate.js' ? ['--json'] : []);

  if (result.status === 0) {
    console.error(`  ✗ ${testCase.name}: ${stage} PASSED a build it should have rejected`);
    failures += 1;
  } else {
    console.log(`  ✓ ${testCase.name}: rejected by ${stage}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

// The menu verifier must be part of the delivery gate, not merely a report a
// caller can forget to run. Corrupt only the visible price while leaving the
// cart price untouched; the final gate must reconcile both against source.
{
  const dir = stageCopy(fixture);
  const menuPath = path.join(dir, 'dist', 'menu.html');
  const original = fs.readFileSync(menuPath, 'utf8');
  const corrupted = original.replace(
    /data-item-price-display="\$?(\d+(?:\.\d{1,2})?)([^"]*)"/,
    (_, amount, suffix) =>
      `data-item-price-display="$${(Number(amount) + 7).toFixed(2)}${suffix}"`,
  );
  if (corrupted === original) {
    console.error('  ✗ source-vs-output price mismatch: could not seed defect');
    failures += 1;
  } else {
    fs.writeFileSync(menuPath, corrupted);
    const result = runStage('quality-gate.js', dir, ['--json']);
    if (result.status === 0) {
      console.error('  ✗ source-vs-output price mismatch: quality-gate.js PASSED bad price');
      failures += 1;
    } else {
      console.log('  ✓ source-vs-output price mismatch: rejected by quality-gate.js');
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

// Model responses do not match the shape the prompt asks for, so the reporting
// layer has to survive object-shaped issues instead of printing [object Object].
{
  const { describeAiIssue, buildReviewPayload } = require('./gemini-client');
  const cases = [
    ['plain string', 'Hero copy duplicated', 'Hero copy duplicated'],
    [
      'object with fixes array',
      { message: 'Sentence appears twice', fixes: ['index.html: .lede', 'index.html: .footer'] },
      'Sentence appears twice [index.html: .lede, index.html: .footer]',
    ],
    ['object with description', { description: 'Thin section' }, 'Thin section'],
  ];
  for (const [label, input, expected] of cases) {
    const actual = describeAiIssue(input);
    if (actual !== expected) {
      console.error(`  ✗ describeAiIssue ${label}: got ${JSON.stringify(actual)}`);
      failures += 1;
    } else {
      console.log(`  ✓ describeAiIssue renders ${label}`);
    }
  }
  if (/\[object Object\]/.test(describeAiIssue({ weird: { nested: 1 } }))) {
    console.error('  ✗ describeAiIssue still leaks [object Object]');
    failures += 1;
  } else {
    console.log('  ✓ describeAiIssue never leaks [object Object]');
  }

  // Payload must stay bounded and keep every page represented; the old
  // approach sliced serialized JSON and could drop later pages entirely.
  const bulk = `<html><body>${'<p>copy here</p>'.repeat(4000)}</body></html>`;
  const payload = buildReviewPayload({
    pages: { 'index.html': bulk, 'menu.html': bulk, 'about.html': bulk, 'contact.html': bulk },
    css: 'a{color:red}'.repeat(9000),
  });
  const size = JSON.stringify(payload).length;
  const pageCount = Object.keys(payload.html).length;
  if (pageCount !== 4) {
    console.error(`  ✗ review payload dropped pages (${pageCount}/4)`);
    failures += 1;
  } else if (size > 60000) {
    console.error(`  ✗ review payload unbounded (${size} chars)`);
    failures += 1;
  } else {
    console.log(`  ✓ review payload bounded (${size} chars, ${pageCount} pages)`);
  }
}

// Cross-page repetition must be stripped after assembly, and footers — which
// are shared chrome by design — must survive untouched.
{
  const { dedupeAcrossPages } = require('./copy-ledger');
  const shared =
    'Two Scotts Barbecue offers authentic barbecue smoked in-house daily with homemade sides and sauces.';
  const footer = `<footer><p>${shared}</p></footer>`;
  const result = dedupeAcrossPages([
    { id: 'index', html: `<main><p>${shared}</p></main>${footer}` },
    { id: 'about', html: `<main><p>${shared}</p><p>Short line.</p></main>${footer}` },
  ]);

  const indexHtml = result.pages[0].html;
  const aboutHtml = result.pages[1].html;
  const aboutBody = aboutHtml.replace(/<footer[\s\S]*?<\/footer>/gi, '');

  if (!indexHtml.includes(shared)) {
    console.error('  ✗ dedupe removed the first occurrence instead of the repeat');
    failures += 1;
  } else if (aboutBody.includes(shared)) {
    console.error('  ✗ dedupe left cross-page duplicate copy in place');
    failures += 1;
  } else if (!aboutHtml.includes(`<footer><p>${shared}</p></footer>`)) {
    console.error('  ✗ dedupe stripped shared footer chrome');
    failures += 1;
  } else if (!aboutBody.includes('Short line.')) {
    console.error('  ✗ dedupe removed short non-duplicate copy');
    failures += 1;
  } else {
    console.log(`  ✓ cross-page copy deduped, footer chrome preserved (${result.removals.length} removed)`);
  }
}

// The review layer must never report a pass it did not actually perform.
{
  const { reviewAndFix } = require('./output-reviewer');
  const dir = stageCopy(fixture);
  const saved = { g: process.env.GEMINI_API_KEY, o: process.env.GOOGLE_API_KEY };
  process.env.GEMINI_API_KEY = '';
  process.env.GOOGLE_API_KEY = '';
  reviewAndFix(path.join(dir, 'dist'))
    .then((res) => {
      if (res.gemini?.pass === true || res.reviewed === true) {
        console.error('  ✗ output-reviewer reported a pass with no API key available');
        failures += 1;
      } else {
        console.log('  ✓ output-reviewer reports not-run instead of pass when unavailable');
      }
    })
    .finally(() => {
      process.env.GEMINI_API_KEY = saved.g || '';
      process.env.GOOGLE_API_KEY = saved.o || '';
      fs.rmSync(dir, { recursive: true, force: true });
      if (failures) {
        console.error(`\n[test-quality-gate] ${failures} blind spot(s) in the self-critique loop`);
        process.exit(1);
      }
      console.log('\nALL SELF-CRITIQUE ADVERSARIAL CASES PASSED');
    });
}
