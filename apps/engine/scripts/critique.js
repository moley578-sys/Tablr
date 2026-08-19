#!/usr/bin/env node
/**
 * Stage 5: post-build critique.
 *
 * Last integrity sweep over everything in dist/ after polish has run, so a
 * post-gate mutation cannot ship unchecked. This stage reports what it can
 * actually measure from the build output — it does not estimate performance or
 * accessibility scores it has no way to observe.
 *
 * Exit 0 = clean, 1 = critical issue found.
 */

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const REQUIRED_PAGES = ['index.html', 'menu.html', 'about.html', 'contact.html'];
const OPTIONAL_PAGES = ['catering.html'];

const indexPath = path.join(DIST, 'index.html');
if (!fs.existsSync(indexPath)) {
  console.error('[ERROR] Production build missing.');
  process.exit(1);
}

const css = (() => {
  try {
    return fs.readFileSync(path.join(DIST, 'styles.css'), 'utf8');
  } catch {
    return '';
  }
})();

const pages = new Map();
for (const name of [...REQUIRED_PAGES, ...OPTIONAL_PAGES]) {
  const file = path.join(DIST, name);
  if (fs.existsSync(file)) pages.set(name, fs.readFileSync(file, 'utf8'));
}

// Source code harvested as prose. Shares the canonical signature list so this
// stage cannot lag behind the generator and gate.
const { CODE_SIGNATURES: CODE_IN_COPY } = require('./copy-sanitizer');

function visibleText(html) {
  return html
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

const critical = [];
const findings = [];

for (const name of REQUIRED_PAGES) {
  if (!pages.has(name)) critical.push(`Missing required page: ${name}`);
}

for (const [name, html] of pages) {
  const text = visibleText(html);

  if (/\{\{[A-Z_]+\}\}/.test(html)) critical.push(`${name}: unresolved template tokens`);
  if (!/<title>[^<]+<\/title>/.test(html)) critical.push(`${name}: missing or empty <title>`);
  if (!/rel="stylesheet" href="styles.css"/.test(html)) {
    critical.push(`${name}: production stylesheet not linked`);
  }
  for (const re of CODE_IN_COPY) {
    if (re.test(text)) {
      critical.push(`${name}: stylesheet/script source rendered as visible copy`);
      break;
    }
  }
  if (/Default Professional|Next-Generation Digital Excellence|Lorem ipsum/i.test(text)) {
    critical.push(`${name}: placeholder copy in shipped output`);
  }

  if (!/<meta name="description"/.test(html)) findings.push(`${name}: missing meta description`);
  if (!/<meta name="viewport"/i.test(html)) findings.push(`${name}: missing viewport meta`);
  if (!/lang="/.test(html)) findings.push(`${name}: missing lang attribute`);
}

if (!css) critical.push('styles.css missing from build');
else if (!/@media/.test(css)) findings.push('No responsive breakpoints in CSS');

const status = critical.length ? 'failed' : 'passed';

console.log('[\u2713] Running post-build critique...');
critical.forEach((c) => console.log(`  \u2717 CRITICAL: ${c}`));
findings.forEach((f) => console.log(`  \u26a0 ${f}`));
if (!critical.length && !findings.length) console.log('  \u2022 No issues found.');
console.log(`[\u2713] Audit complete. Critical: ${critical.length} | Findings: ${findings.length}`);

console.log(
  JSON.stringify({
    pages_checked: [...pages.keys()],
    critical,
    findings,
    status,
  }),
);

if (critical.length) process.exit(1);
