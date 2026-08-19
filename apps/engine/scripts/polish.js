#!/usr/bin/env node
/**
 * Autonomous Web Designer Engine — Stage 4: Visual & Integrity Polish (v3.0)
 *
 * Safe, production-oriented refinements on the generated page:
 *   - Content integrity: fail if unresolved {{tokens}} or placeholder copy leak
 *   - Security: upgrade external http:// links to https://
 *   - Adds a build marker (idempotent)
 * No layout-breaking overrides and no external runtime dependencies.
 */

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const indexPath = path.join(ROOT, 'dist', 'index.html');

if (!fs.existsSync(indexPath)) {
  console.error('[ERROR] Production build missing. Run Stage 3 (generate) first.');
  process.exit(1);
}

// Every page ships, so every page gets the same treatment. Limiting this to
// index.html left insecure external links and stray tokens on menu/contact.
const PAGES = ['index.html', 'menu.html', 'about.html', 'contact.html', 'catering.html'];
const present = PAGES.filter((p) => fs.existsSync(path.join(ROOT, 'dist', p)));

let bible = { niche: 'unknown', brand_entities: {} };
const biblePath = path.join(ROOT, 'brand_colors.json');
if (fs.existsSync(biblePath)) {
  try { bible = JSON.parse(fs.readFileSync(biblePath, 'utf8')); } catch (_) { /* ignore */ }
}
const entities = bible.brand_entities || {};

// 1. Content integrity
const issues = [];
for (const page of present) {
  const source = fs.readFileSync(path.join(ROOT, 'dist', page), 'utf8');
  if (/\{\{[A-Z_]+\}\}/.test(source)) issues.push(`${page}: unresolved template tokens`);
  if (/Default Professional|Next-Generation Digital Excellence|Lorem ipsum/i.test(source)) {
    issues.push(`${page}: placeholder copy detected`);
  }
  if (!/<meta name="viewport"/i.test(source)) issues.push(`${page}: missing viewport meta`);
}

if (issues.length) {
  console.error('FAILED: Content integrity — ' + issues.join('; '));
  process.exit(1);
}

// 2. Security: force https on external anchors, across every shipped page.
for (const page of present) {
  const file = path.join(ROOT, 'dist', page);
  const before = fs.readFileSync(file, 'utf8');
  let after = before.replace(/(<a\s[^>]*href=")http:\/\//gi, '$1https://');
  if (page === 'index.html' && !after.includes('ENGINE_POLISH')) {
    after = after.replace('</body>', `<!-- [ENGINE_POLISH_V3] ${new Date().toISOString()} -->\n</body>`);
  }
  if (after !== before) fs.writeFileSync(file, after);
}

console.log(`
--------------------------------------------------
CONFIRMATION_LOG
Niche: ${bible.niche_label || bible.niche}
Brand Name: ${entities.name || '(env-provided)'}
Service Signals: ${(entities.services || []).length}
Accent: ${(bible.palette || {}).accent || '(niche default)'}
--------------------------------------------------`);
console.log('[\u2713] Visual & integrity polish applied.');
console.log(JSON.stringify({
  status: 'polished',
  timestamp: new Date().toISOString(),
  pages_polished: present,
  applied_rules: ['integrity_validation', 'secure_links', 'build_marker']
}));
