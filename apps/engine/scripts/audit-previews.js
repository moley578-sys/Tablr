#!/usr/bin/env node
/** Quick audit of test-matrix dist outputs */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const base = path.join(ROOT, 'jobs', 'test-matrix');
const ids = fs.readdirSync(base).filter((d) => {
  const p = path.join(base, d);
  return (
    fs.statSync(p).isDirectory() &&
    fs.existsSync(path.join(p, 'dist', 'index.html'))
  );
});

const rows = [];
for (const id of ids) {
  const dir = path.join(base, id);
  let brand = {};
  try {
    brand = JSON.parse(
      fs.readFileSync(path.join(dir, 'brand_colors.json'), 'utf8'),
    );
  } catch {
    /* ignore */
  }
  const menu = fs.readFileSync(path.join(dir, 'dist', 'menu.html'), 'utf8');
  const about = fs.readFileSync(path.join(dir, 'dist', 'about.html'), 'utf8');
  const contact = fs.readFileSync(
    path.join(dir, 'dist', 'contact.html'),
    'utf8',
  );
  const emptyImg = (menu.match(/data-item-image=""/g) || []).length;
  const addCart = (menu.match(/data-action="add-cart"/g) || []).length;
  const lede = (about.match(/class="lede">([^<]+)/) || [])[1] || '';
  const phone = (contact.match(/tel:([0-9+]+)/) || [])[1] || 'none';
  const junk =
    /aggregator|no-frills|could not automatically|hello@domain|URL Source|OrderCounter/i.test(
      `${lede} ${menu.slice(0, 2000)} ${contact.slice(0, 1500)}`,
    );
  let gate = '?';
  try {
    execFileSync('node', [path.join(__dirname, 'quality-gate.js'), '--json'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    gate = 'PASS';
  } catch (e) {
    const out = (e.stdout || e.stderr || '').toString();
    const m = out.match(/"critical_issues":\s*\[([^\]]*)\]/);
    gate = m ? `FAIL: ${m[1].slice(0, 120)}` : 'FAIL';
  }
  rows.push({
    id,
    name: (brand.brand_entities?.name || id).slice(0, 28),
    menuItems: brand.extraction?.menu_items_found || 0,
    addCart,
    emptyImg,
    junk: junk ? 'yes' : 'no',
    gate: gate.slice(0, 60),
    lede: lede.slice(0, 55),
  });
}

console.log('\nPreview audit — jobs/test-matrix/*/dist\n');
console.table(rows);
