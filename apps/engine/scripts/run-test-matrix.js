#!/usr/bin/env node
/**
 * Tablr Phase 1 — Restaurant test matrix runner
 *
 * Runs extract → analyze → generate for each restaurant in config/test-restaurants.json
 * and writes a summary to jobs/test-matrix/results.json
 *
 * Usage:
 *   node scripts/run-test-matrix.js              # all restaurants
 *   node scripts/run-test-matrix.js --sample     # 5 diverse sites (saves API credits)
 *   node scripts/run-test-matrix.js donkey-taqueria madcap-coffee   # subset by id
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

require('dotenv').config();

const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'config', 'test-restaurants.json');
const RESULTS_DIR = path.join(ROOT, 'jobs', 'test-matrix');

const SAMPLE_IDS = [
  'madcap-coffee',
  'mitten-brewing',
  'donkey-taqueria',
  'terra-gr',
  'two-scotts-bbq',
];

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const argv = process.argv.slice(2);
const useSample = argv.includes('--sample');
// By default a PARTIAL result fails the process so CI/humans can't mistake a
// failed quality gate for a pass. Pass --allow-partial to tolerate it.
const allowPartial = argv.includes('--allow-partial');
const filterIds = argv.filter((a) => !a.startsWith('--'));

let restaurants = config.restaurants.filter(
  (r) => !filterIds.length || filterIds.includes(r.id),
);
if (useSample) {
  restaurants = SAMPLE_IDS.map((id) => config.restaurants.find((r) => r.id === id)).filter(
    Boolean,
  );
}

if (!restaurants.length) {
  console.error('No matching restaurants. IDs:', filterIds.join(', '));
  process.exit(1);
}

function run(cmd, args, cwd, businessName) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BUSINESS_NAME: businessName || '' },
  });
}

function verifyOutput(jobDir) {
  const dist = path.join(jobDir, 'dist');
  const brandPath = path.join(jobDir, 'brand_colors.json');
  const checks = {
    brand_json: fs.existsSync(brandPath),
    dist_index_html: fs.existsSync(path.join(dist, 'index.html')),
    dist_menu_html: fs.existsSync(path.join(dist, 'menu.html')),
    dist_about_html: fs.existsSync(path.join(dist, 'about.html')),
    dist_contact_html: fs.existsSync(path.join(dist, 'contact.html')),
    dist_styles_css: fs.existsSync(path.join(dist, 'styles.css')),
    mobile_viewport_meta: false,
    niche_food: false,
    business_name: null,
  };

  if (checks.brand_json) {
    const brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));
    checks.niche_food = brand.niche === 'food';
    checks.business_name = brand.brand_entities?.name || null;
    checks.contact_fields = brand.brand_entities?.contact || {};
    checks.menu_items = brand.extraction?.menu_items_found || 0;
    checks.extraction_method = brand.extraction?.method || 'unknown';
    checks.api_usage = brand.extraction?.api_usage || {};
    checks.has_hero_image = (brand.brand_entities?.images || []).some(
      (u) => u && !/logo|200x/i.test(u),
    );
    checks.has_menu_cards = false;
  }

  if (checks.dist_menu_html) {
    const menuHtml = fs.readFileSync(path.join(dist, 'menu.html'), 'utf8');
    checks.has_menu_cards =
      (/data-action="add-cart"|side-menu-item|menu-magazine-item|menu-compact-item|menu-card/.test(menuHtml) &&
        !/could not automatically import/i.test(menuHtml));
    checks.has_menu_boards = /menu-board-grid/.test(menuHtml);
    checks.has_add_to_cart = /data-action="add-cart"/.test(menuHtml);
    checks.call_to_order_menu =
      /We're building our online menu|Call us to place your order/i.test(menuHtml) && !checks.has_add_to_cart;
    // Count category headings across every menu surface the generator can emit.
    // Diversified layouts use different class names (side-list / cards / magazine /
    // compact); matching only the taqueria classes false-failed the matrix.
    checks.menu_categories = (
      menuHtml.match(
        /side-menu-category-title|menu-section-head|menu-magazine-cat-title|menu-compact-cat|menu-category-nav-link/g,
      ) || []
    ).length;
    checks.menu_mode =
      (/menu-showcase-block/.test(menuHtml) && 'category-showcase') ||
      (/menu-rail-block/.test(menuHtml) && 'category-rail') ||
      (/menu-magazine-block/.test(menuHtml) && 'magazine') ||
      (/menu-compact-block/.test(menuHtml) && 'compact') ||
      (/side-menu-list/.test(menuHtml) && 'side-list') ||
      (/menu-card-grid/.test(menuHtml) && 'cards') ||
      (/menu-board-grid/.test(menuHtml) && 'board-gallery') ||
      'unknown';
    checks.menu_images = (menuHtml.match(/data-item-image="https?:/g) || []).length;
    checks.has_category_visuals = /menu-cat-visual|menu-rail-visual|side-menu-thumb/.test(menuHtml);
  }

  checks.has_catering_page = fs.existsSync(path.join(dist, 'catering.html'));

  if (checks.dist_index_html) {
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    checks.nav_links = [...html.matchAll(/<nav class="nav-links"[^>]*>([\s\S]*?)<\/nav>/gi)]
      .flatMap((m) => [...m[1].matchAll(/href="([^"]+)"/g)].map((x) => x[1]));
    checks.nav_has_catering = (checks.nav_links || []).includes('catering.html');
    checks.mobile_viewport_meta = /name=["']viewport["']/i.test(html);
    checks.composition = (html.match(/data-composition="([^"]+)"/) || [])[1] || '';
    checks.has_menu_preview = /menu-preview-block|featured-scroll-block/.test(html);
    checks.hero_style = ((html.match(/hero--([a-z-]+)/) || [])[1]) || '';
    checks.section_fingerprint = [
      /hero--/.test(html) && 'hero',
      /location-bar/.test(html) && 'location',
      /menu-preview-block|featured-scroll-block/.test(html) && 'menu',
      /taqueria-specialties/.test(html) && 'specialties',
      /catering-block/.test(html) && 'catering',
      /about-teaser/.test(html) && 'about',
      /class="trust"/.test(html) && 'trust',
    ]
      .filter(Boolean)
      .join('+');
    const eyebrow = (html.match(/class="eyebrow"[^>]*>\s*([^<]+)/i) || [])[1] || '';
    checks.stale_eyebrow = /^authentic\s+\w+$/i.test(eyebrow.trim());
    const featuredNames = [...html.matchAll(/data-item-name="([^"]+)"/g)].map((m) => m[1]);
    checks.weak_featured = featuredNames.filter((name) =>
      /^(?:only|extra|add)\b|^\d+\s+(?:jalape|onion|salsa)|chips?\s*(?:&amp;|&|and)\s*salsa/i.test(name),
    );
    checks.featured_ok = checks.weak_featured.length === 0;
    if (checks.stale_eyebrow || checks.weak_featured.length) {
      checks.quality_passed = false;
    }
  }

  // quality_passed may have been set above before index checks; recompute carefully
  const baseQuality =
    (checks.menu_items >= 2 || checks.has_add_to_cart || checks.call_to_order_menu) &&
    checks.has_hero_image &&
    (checks.menu_categories >= 2 || checks.menu_items <= 14 || checks.call_to_order_menu);
  checks.quality_passed =
    baseQuality && checks.featured_ok !== false && checks.stale_eyebrow !== true;

  checks.passed = [
    checks.brand_json,
    checks.dist_index_html,
    checks.dist_menu_html,
    checks.dist_about_html,
    checks.dist_contact_html,
    checks.dist_styles_css,
    checks.mobile_viewport_meta,
    checks.niche_food,
    checks.quality_passed,
  ].every(Boolean);

  return checks;
}

const results = [];

console.log(`\nTablr test matrix — ${restaurants.length} restaurant(s)${useSample ? ` (sample ${SAMPLE_IDS.length}/${config.restaurants.length})` : ''}\n`);

const MAX_QUALITY_ATTEMPTS = 3;

for (const restaurant of restaurants) {
  const jobDir = path.join(RESULTS_DIR, restaurant.id);
  fs.mkdirSync(jobDir, { recursive: true });

  const entry = {
    id: restaurant.id,
    name: restaurant.name,
    type: restaurant.type,
    url: restaurant.url,
    status: 'pending',
    error: null,
    checks: null,
    api_usage: null,
    quality_attempts: 0,
  };

  process.stdout.write(`→ ${restaurant.name} (${restaurant.url}) ... `);

  try {
    let gatePassed = false;
    for (let attempt = 1; attempt <= MAX_QUALITY_ATTEMPTS; attempt += 1) {
      entry.quality_attempts = attempt;
      run('python', [path.join(ROOT, 'scripts', 'extract_brand.py'), restaurant.url], jobDir, restaurant.name);
      run('node', [path.join(ROOT, 'scripts', 'analyze_competitors.js'), restaurant.url], jobDir, restaurant.name);
      run('node', [path.join(ROOT, 'scripts', 'generate.js')], jobDir, restaurant.name);
      run('node', [path.join(ROOT, 'scripts', 'build-css.js')], jobDir, restaurant.name);
      // Polish mutates dist/, so it has to run before the gate judges it.
      run('node', [path.join(ROOT, 'scripts', 'polish.js')], jobDir, restaurant.name);
      try {
        run('node', [path.join(ROOT, 'scripts', 'quality-gate.js'), '--json'], jobDir, restaurant.name);
        gatePassed = true;
        break;
      } catch (gateErr) {
        if (attempt === MAX_QUALITY_ATTEMPTS) {
          console.error(`  [quality-gate] Failed after ${attempt} attempts`);
        }
      }
    }

    run('node', [path.join(ROOT, 'scripts', 'critique.js')], jobDir, restaurant.name);

    entry.checks = verifyOutput(jobDir);
    entry.checks.quality_gate_passed = gatePassed;
    entry.api_usage = entry.checks.api_usage || {};
    entry.status = entry.checks.passed && gatePassed ? 'pass' : 'partial';
    console.log(entry.status === 'pass' ? 'PASS' : 'PARTIAL');
  } catch (err) {
    entry.status = 'fail';
    entry.error = (err.stderr || err.message || String(err)).trim().slice(0, 500);
    console.log('FAIL');
    console.error(`  ${entry.error.split('\n')[0]}`);
  }

  results.push(entry);
}

const summary = {
  run_at: new Date().toISOString(),
  total: results.length,
  passed: results.filter((r) => r.status === 'pass').length,
  partial: results.filter((r) => r.status === 'partial').length,
  failed: results.filter((r) => r.status === 'fail').length,
  results,
};

fs.writeFileSync(
  path.join(RESULTS_DIR, 'results.json'),
  JSON.stringify(summary, null, 2),
);

console.log('\n--- Summary ---');
console.log(`Passed:  ${summary.passed}/${summary.total}`);
console.log(`Partial: ${summary.partial}/${summary.total}`);
console.log(`Failed:  ${summary.failed}/${summary.total}`);
console.log(`Results: jobs/test-matrix/results.json\n`);

const partialFails = summary.partial > 0 && !allowPartial;
if (partialFails) {
  console.log('PARTIAL results present — failing (use --allow-partial to tolerate).');
}
process.exit(summary.failed > 0 || partialFails ? 1 : 0);
