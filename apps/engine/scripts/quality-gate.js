#!/usr/bin/env node
/**
 * Quality gate — blocks delivery until the site meets modern multipage standards.
 * Uses static checks + a Gemini review (GEMINI_API_KEY).
 *
 * Usage: node scripts/quality-gate.js [--json] [--strict] [--require-ai]
 * Exit 0 = pass, 1 = fail (pipeline must not ship).
 *
 * The model review is best-effort by default so keyless local runs still work,
 * but a review that could not run is reported as such and caps the score — it
 * is never laundered into a clean 100. Pass --require-ai (or set
 * QUALITY_GATE_REQUIRE_AI=1) on anything shipping to a customer.
 */

const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { requestJson, buildReviewPayload, describeAiIssue } = require('./gemini-client');
const { CODE_SIGNATURES } = require('./copy-sanitizer');
const { verifyMenu } = require('./menu-verifier');
const { resolveTaxPolicy, MAX_PLAUSIBLE_RATE } = require('./tax-policy');
const { isWeakCopy } = require('./content-planner');

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const BRAND_PATH = path.join(ROOT, 'brand_colors.json');
const strict = process.argv.includes('--strict');
const jsonOnly = process.argv.includes('--json');
const requireAi =
  process.argv.includes('--require-ai') || process.env.QUALITY_GATE_REQUIRE_AI === '1';

// Ceiling for a build whose model review never ran. Keeps the headline number
// honest: deterministic checks alone cannot earn a perfect score.
const MAX_SCORE_WITHOUT_AI = 85;

const REQUIRED_PAGES = ['index.html', 'menu.html', 'about.html', 'contact.html'];
const OPTIONAL_PAGES = ['catering.html'];

function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Deterministic structural audit of the rendered markup.
 *
 * Runs with or without an API key so rendering regressions are caught by the
 * build rather than by a model that may or may not notice them.
 */
function auditMarkup(pages) {
  const issues = [];
  const decorativeCounts = new Map();

  for (const [page, html] of Object.entries(pages)) {
    if (!html) continue;

    // Signed CDN paths must not be rewritten; the signature covers the options.
    for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/gi)) {
      const src = m[1];
      if (/\/[A-Za-z0-9_-]{20,}\/(?:resize|rs|fit|crop):/i.test(src) && !/resize:fit:720:720|resize:fit:\d+:\d+/i.test(src)) {
        issues.push(`${page}: signed image URL appears malformed (${src.slice(0, 80)}…)`);
      }
      if (/^\s*$/.test(src) || /undefined|\[object/.test(src)) {
        issues.push(`${page}: image with empty or invalid src`);
      }
    }

    // Containers that render as visible empty frames.
    for (const cls of ['hero-taqueria-visual', 'hero-split-visual', 'about-visual', 'menu-card-media']) {
      const re = new RegExp(`class="[^"]*${cls}[^"]*"[^>]*>\\s*</div>`, 'gi');
      if (re.test(html)) issues.push(`${page}: empty <div class="${cls}"> rendered`);
    }

    // Only static copy counts: data-bound modal templates and decorative spans
    // are filled or drawn at runtime and are legitimately empty in source.
    for (const m of html.matchAll(/<(p|h[1-6]|li)([^>]*)>\s*<\/\1>/gi)) {
      const attrs = m[2] || '';
      if (/\bdata-[a-z-]+/i.test(attrs) || /aria-hidden/i.test(attrs)) continue;
      issues.push(`${page}: empty <${m[1]}> rendered`);
    }
    if (/\{\{[A-Z_]+\}\}/.test(html)) issues.push(`${page}: unresolved template token`);

    // Inline stylesheet/script bodies harvested as prose. Only body copy is
    // checked: the page's own <style>/<script> blocks are legitimate.
    const bodyCopy = html
      .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    // Uses the canonical detector so the gate cannot fall behind the generator
    // and extractor as new leak shapes are found.
    const leakSignature = CODE_SIGNATURES.find((re) => re.test(bodyCopy));
    if (leakSignature) {
      const hit = bodyCopy.match(leakSignature);
      issues.push(
        `${page}: stylesheet/script source rendered as copy ("${String(hit?.[0] || '').slice(0, 48)}")`,
      );
    }

    // Niche wording baked into markup rather than derived from venue data.
    for (const m of html.matchAll(/alt="([^"]*)"/gi)) {
      if (/fresh (?:mexican|italian|chinese|thai|indian) food/i.test(m[1])) {
        issues.push(`${page}: hardcoded cuisine phrasing in alt text ("${m[1]}")`);
      }
    }

    // Catches a bespoke flourish that was pasted onto every page. Shared
    // component-library elements (`ui-*`) are excluded: consistent reuse of a
    // system primitive is the intent, not boilerplate.
    for (const m of html.matchAll(/class="([^"]*(?:accent|trim|divider|rule)[^"]*)"/gi)) {
      const key = m[1].trim();
      if (/(?:^|\s)ui-/.test(key)) continue;
      decorativeCounts.set(key, (decorativeCounts.get(key) || 0) + 1);
    }
  }

  for (const [cls, count] of decorativeCounts) {
    if (count > 2) issues.push(`decorative element "${cls}" repeats ${count} times across pages`);
  }

  return issues;
}

/**
 * Photographed menu pages must be spread out, not stockpiled or repeated.
 *
 * These images were being emitted as one block — originally a collapsed grid at
 * the foot of the menu page, later a single rail — while the home page re-showed
 * the same photos. They are now dealt out one per placement, and this check
 * keeps it that way: the same page must not appear twice, and a single container
 * must not hoard them.
 */
/**
 * The cart must not promise a payable total it cannot compute. Tax is only
 * legitimate when the venue's own content states it, so this rejects both an
 * unlabelled "Total" over pre-tax prices and a rate that came from nowhere.
 */
function auditTaxPresentation(pages, brand) {
  const issues = [];
  const policy = resolveTaxPolicy(brand);
  const html = Object.values(pages).join('\n');
  if (!/data-cart-subtotal\b/.test(html)) return issues;

  const declaredMode = (html.match(/data-tax-mode="([^"]*)"/) || [])[1] || '';
  const declaredRate = (html.match(/data-tax-rate="([^"]*)"/) || [])[1] || '';

  if (declaredMode !== policy.mode) {
    issues.push(`page declares tax mode "${declaredMode}" but the source supports "${policy.mode}"`);
  }
  if (declaredRate && policy.mode !== 'exclusive') {
    issues.push(`a tax rate (${declaredRate}) is applied without a source statement`);
  }
  if (declaredRate) {
    const rate = Number(declaredRate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > MAX_PLAUSIBLE_RATE) {
      issues.push(`implausible tax rate ${declaredRate}`);
    } else if (policy.rate && Math.abs(rate - policy.rate) > 0.0001) {
      issues.push(`tax rate ${rate} does not match the stated ${policy.rate}`);
    }
  }
  if (policy.mode === 'unknown') {
    // Nothing verified: the visible figure has to read as a subtotal.
    const totalRowVisible = /data-cart-total-row(?![^>]*hidden)/.test(html);
    if (totalRowVisible) {
      issues.push('a final "Total" is shown though tax is unknown — must read as a subtotal');
    }
    if (!/data-cart-tax-note[^>]*>[^<]*\w/.test(html)) {
      issues.push('no note tells the guest tax is added at checkout');
    }
  }
  return issues;
}

/**
 * A guest comparing the site with the printed menu must not find a dish priced
 * two ways, or an order code ("S 7.") sitting in a dish name.
 */
function auditMenuPrices(pages) {
  const issues = [];
  const pricesByName = new Map(); // name -> Set(price)
  const codeNames = new Set();

  for (const html of Object.values(pages)) {
    if (!html) continue;
    for (const match of html.matchAll(
      /data-item-name="([^"]*)"[\s\S]{0,300}?data-item-price="([^"]*)"/g,
    )) {
      const name = match[1].trim();
      const price = match[2].trim();
      if (!name) continue;
      if (/^[A-Z]{0,2}\s?\d{1,3}[.)]\s/.test(name)) codeNames.add(name);
      if (!price) continue;
      if (!pricesByName.has(name)) pricesByName.set(name, new Set());
      pricesByName.get(name).add(price);
    }
  }

  for (const [name, prices] of pricesByName) {
    if (prices.size > 1) {
      issues.push(`"${name}" is priced ${[...prices].map((p) => `$${p}`).join(' and ')}`);
    }
  }
  for (const name of codeNames) {
    issues.push(`order code left in dish name: "${name}"`);
  }
  return issues;
}

function auditPrintedPagePlacement(pages) {
  const issues = [];
  const locations = new Map(); // image src -> [page/context]

  for (const [page, html] of Object.entries(pages)) {
    if (!html) continue;
    const figures = [
      ...html.matchAll(
        /<figure class="[^"]*(?:printed-menu-page|menu-cat-visual--board)[^"]*"[\s\S]*?<\/figure>/g,
      ),
    ].map((m) => m[0]);

    for (const figure of figures) {
      const src = figure.match(/src="([^"]+)"/)?.[1];
      if (src) locations.set(src, [...(locations.get(src) || []), page]);
    }

    // Several printed pages inside one wrapper is the pile-up returning.
    for (const block of html.matchAll(/<div class="[^"]*(?:ui-rail-track|menu-board-grid)[^"]*"[\s\S]*?<\/div>/g)) {
      const count = (block[0].match(/printed-menu-page/g) || []).length;
      if (count > 2) {
        issues.push(`${page}: ${count} printed menu pages stacked in one block`);
      }
    }
  }

  for (const [src, at] of locations) {
    if (at.length > 1) {
      issues.push(
        `printed menu page shown on ${[...new Set(at)].join(', ')} (${src.split('/').pop()})`,
      );
    }
  }

  return issues;
}

/**
 * Find copy that is repeated instead of written.
 *
 * The generator was reusing one positioning line as the hero lede, the footer
 * blurb and the about teaser, so a site read as though it had nothing else to
 * say. Site-wide chrome legitimately repeats page to page, so a sentence is
 * only reported when it appears more than once *within* a page, or in genuine
 * content slots on more than one page.
 */
function auditDuplicateCopy(pages) {
  const issues = [];
  const seen = new Map(); // fingerprint -> { pages:Set, occurrences, sample }

  const fingerprint = (s) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const sentences = (html) => {
    const out = [];
    for (const m of html.matchAll(/<(p|h[1-6]|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      // Short lines (labels, nav items, prices) collide harmlessly.
      if (fingerprint(text).split(' ').filter(Boolean).length < 12) continue;
      out.push(text);
    }
    return out;
  };

  for (const [page, html] of Object.entries(pages)) {
    if (!html) continue;
    const body = html
      .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');

    // A footer repeating page-to-page is site-wide chrome, not lazy copy, so
    // it is excluded from the cross-page comparison. It is still compared
    // against the page it sits on, which is where echoing the hero shows up.
    const withoutFooter = body.replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ');

    const perPage = new Map();
    const samples = new Map();
    for (const text of sentences(body)) {
      const fp = fingerprint(text);
      perPage.set(fp, (perPage.get(fp) || 0) + 1);
      samples.set(fp, text);
    }
    for (const [fp, count] of perPage) {
      if (count > 1) {
        issues.push(
          `${page}: same sentence rendered ${count} times on one page ("${samples.get(fp).slice(0, 70)}…")`,
        );
      }
    }

    for (const text of sentences(withoutFooter)) {
      const fp = fingerprint(text);
      if (!seen.has(fp)) seen.set(fp, { pages: new Set(), sample: text });
      seen.get(fp).pages.add(page);
    }
  }

  for (const { pages: onPages, sample } of seen.values()) {
    if (onPages.size > 1) {
      issues.push(
        `same copy reused across ${[...onPages].join(', ')} ("${sample.slice(0, 70)}…")`,
      );
    }
  }

  return issues;
}

/**
 * Catch malformed stylesheets: unbalanced braces and declarations that sit
 * outside any rule (a lost selector silently drops the styles that follow).
 */
function auditCss(css) {
  const issues = [];
  const stripped = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let buffer = '';

  for (const ch of stripped) {
    if (ch === '{') {
      depth += 1;
      buffer = '';
    } else if (ch === '}') {
      depth -= 1;
      buffer = '';
      if (depth < 0) {
        issues.push('stray closing brace in stylesheet');
        depth = 0;
      }
    } else if (ch === ';' && depth === 0) {
      const decl = buffer.trim();
      if (/^[a-z-]+\s*:/i.test(decl) && !/^@/.test(decl)) {
        issues.push(`declaration outside any rule: "${decl.slice(0, 60)}"`);
      }
      buffer = '';
    } else {
      buffer += ch;
    }
  }
  if (depth > 0) issues.push(`${depth} unclosed rule block(s) in stylesheet`);

  return [...new Set(issues)];
}

/**
 * Run the model review.
 *
 * Always resolves to a status envelope, never bare `null`. Collapsing every
 * transport failure into `null` is what let a rate-limited review read as
 * "reviewed and clean": the caller could not tell "no issues found" apart from
 * "the reviewer never ran".
 */
async function callGeminiReview(payload) {
  const prompt = `You are a senior front-end reviewer inspecting the FULL generated source of a
restaurant website before it ships. You are reading the real HTML and CSS, not a summary.

Return JSON only:
{"pass":boolean,"score":0-100,"critical_issues":[],"warnings":[],"fixes":[]}

Report a CRITICAL issue for any of the following:
- An <img> that will not load (malformed URL, signed CDN path whose processing
  options were rewritten, empty src) or a visible container that would render
  as an empty bordered frame
- A decorative element (accent bar, divider, rule) that appears identically on
  every page or is clearly generic boilerplate rather than a design choice
- The same dish, category, or sentence presented twice on one page
- Copy hardcoded to one cuisine ("fresh Mexican food", "Authentic X") instead of
  derived from this venue's data
- Menu sections ordered illogically: sides, extras, or drinks before mains
- Modifier options that cannot apply to the item (protein choice on a drink)
- Unresolved template tokens, malformed CSS, or declarations outside a rule
- Contact details or copy that came from the ordering platform rather than the venue

Report a WARNING for thin sections, weak hierarchy, or low-information copy.
In "fixes", name the exact selector, element, or string to change.

Pages may be truncated; judge only what you can see and do not report missing
sections as issues.

SITE SOURCE:
${JSON.stringify(payload)}`;

  const result = await requestJson(prompt, { timeoutMs: 45000 });
  return result.ok
    ? { ran: true, review: result.data, model: result.model }
    : { ran: false, reason: result.reason, detail: result.detail || '' };
}

async function runGate() {
  const findings = [];
  const critical = [];

  const manifest = (() => {
    try {
      return JSON.parse(readSafe(path.join(DIST, 'build-manifest.json')) || '{}');
    } catch {
      return {};
    }
  })();
  const pagePlan = Array.isArray(manifest.page_plan) ? manifest.page_plan.filter(Boolean) : [];
  const landingOnly =
    manifest.landing_mode === 'phone-only' ||
    (pagePlan.length === 1 && pagePlan[0] === 'index');
  const requiredPages = landingOnly
    ? ['index.html']
    : pagePlan.length
      ? pagePlan.map((id) => `${id}.html`)
      : REQUIRED_PAGES;

  for (const page of requiredPages) {
    if (!fs.existsSync(path.join(DIST, page))) {
      critical.push(`Missing required page: ${page}`);
    }
  }

  if (!fs.existsSync(path.join(DIST, 'styles.css'))) {
    critical.push('Missing styles.css');
  }

  const indexHtml = readSafe(path.join(DIST, 'index.html'));
  const menuHtml = landingOnly ? '' : readSafe(path.join(DIST, 'menu.html'));
  const aboutHtml = landingOnly ? '' : readSafe(path.join(DIST, 'about.html'));
  const contactHtml = landingOnly ? '' : readSafe(path.join(DIST, 'contact.html'));
  const cateringHtml = landingOnly ? '' : readSafe(path.join(DIST, 'catering.html'));
  const css = readSafe(path.join(DIST, 'styles.css'));

  if (landingOnly) {
    if (!/tel:\d{7,}/i.test(indexHtml)) {
      critical.push('Phone-only landing is missing a tel: call CTA');
    }
  }

  let brand = {};
  try {
    if (fs.existsSync(BRAND_PATH)) {
      brand = JSON.parse(readSafe(BRAND_PATH));
    }
  } catch {
    brand = {};
  }

  const allHtml = [indexHtml, menuHtml, aboutHtml, contactHtml, cateringHtml].join('\n');
  if (/\{\{[A-Z_]+\}\}/.test(allHtml)) critical.push('Unresolved template tokens in HTML');
  if (/Lorem ipsum|Default Professional|could not automatically import/i.test(allHtml)) {
    findings.push('Placeholder or fallback copy detected');
  }
  if (/contact-free delivery|^\s*Q\)/im.test(allHtml)) {
    findings.push('Aggregator FAQ copy leaked into site');
  }
  // Ordering-platform marketing and geo-gating must never surface as brand copy.
  if (
    /restaurant pos|pos system|switch to toast|outgrown your tech|we'?ll handle the tech|isn'?t available in your region|back to united states/i.test(
      allHtml,
    )
  ) {
    critical.push('Ordering-platform boilerplate leaked into site copy');
  }
  // A story page that restates the homepage cards adds no information.
  const specialtyTitles = (html) =>
    [...html.matchAll(/class="taqueria-specialty-card"[\s\S]{0,120}?<h3[^>]*>([^<]+)/gi)].map((m) => m[1].trim());
  const homeSpecialties = specialtyTitles(indexHtml);
  const aboutSpecialties = specialtyTitles(aboutHtml);
  if (
    homeSpecialties.length &&
    aboutSpecialties.length &&
    aboutSpecialties.every((t) => homeSpecialties.includes(t))
  ) {
    critical.push('About page repeats the homepage specialty cards verbatim');
  }

  // Homepage must not stack overlapping menu surfaces on the same categories.
  const homeSpecialtiesLower = homeSpecialties.map((t) => t.toLowerCase());
  const featuredCategoriesEarly = [
    ...new Set(
      [...indexHtml.matchAll(/data-item-category="([^"]+)"/g)].map((m) => m[1].toLowerCase()).filter(Boolean),
    ),
  ];
  if (homeSpecialtiesLower.length && featuredCategoriesEarly.length) {
    const specialtyOverlap = homeSpecialtiesLower.filter((t) => featuredCategoriesEarly.includes(t));
    if (specialtyOverlap.length) {
      critical.push(`Homepage menu surfaces overlap on categories: ${specialtyOverlap.join(', ')}`);
    }
  }

  // Nav/footer must match generated optional pages.
  const navHrefs = [...indexHtml.matchAll(/<nav class="nav-links"[^>]*>([\s\S]*?)<\/nav>/gi)]
    .flatMap((m) => [...m[1].matchAll(/href="([^"]+)"/g)].map((x) => x[1]));
  if (cateringHtml) {
    if (!/catering-block|catering-hero|Catering from/i.test(cateringHtml)) {
      critical.push('catering.html present but empty of catering content');
    }
    if (!navHrefs.includes('catering.html')) {
      critical.push('catering.html exists but is missing from primary nav');
    }
  } else if (/href="catering.html"/.test(indexHtml)) {
    critical.push('Nav links to catering.html but the page was not generated');
  }
  // The split story layout needs either art or the collapsed variant.
  if (/class="container about-split"/.test(aboutHtml) && !/about-visual/.test(aboutHtml)) {
    findings.push('About split layout rendered without art (empty grid column)');
  }
  if (!/<meta name="viewport"/i.test(indexHtml)) critical.push('Missing viewport meta');
  if (!/@media/i.test(css)) findings.push('No responsive breakpoints in CSS');

  let callToOrderMenu = false;
  if (!landingOnly) {
  const addCartCount = (menuHtml.match(/data-action="add-cart"/g) || []).length;
  const hasBoardGallery = /menu-board-grid|menu-board-block/.test(menuHtml);
  const categoryCount = (
    menuHtml.match(
      /side-menu-category-title|menu-section-head|menu-magazine-cat-title|menu-compact-cat|menu-rail-category|menu-showcase-category|menu-category-nav-link/g,
    ) || []
  ).length;
  callToOrderMenu =
    /We're building our online menu|Call us to place your order|Call to Order/i.test(menuHtml) &&
    addCartCount === 0 &&
    !hasBoardGallery;
  if (addCartCount < 3 && !callToOrderMenu && !hasBoardGallery) {
    critical.push(`Menu lacks add-to-cart items (${addCartCount} found, need ≥3)`);
  }
  if (
    callToOrderMenu &&
    !hasBoardGallery &&
    (brand.extraction?.menu_items_found || 0) >= 4
  ) {
    critical.push(
      'Structured menu was extracted but the site renders call-to-order instead of menu content',
    );
  }
  if (categoryCount < 2 && addCartCount > 8) findings.push('Large menu but weak category organization');

  const servedAsName = (menuHtml.match(/<h[34][^>]*>\s*Served with /gi) || []).length;
  if (servedAsName > 0) critical.push('Menu items using description text as titles');

  // ── Menu taxonomy: accompaniments must not lead the menu ──
  const renderedCats = [
    ...menuHtml.matchAll(
      /class="[^"]*(?:side-menu-category-title|menu-section-head|menu-magazine-cat-title|menu-compact-cat)[^"]*"[^>]*>\s*([^<]{2,44})/gi,
    ),
  ]
    .map((m) => m[1].replace(/&amp;/g, '&').trim())
    // Whitespace-only captures used to count as unnamed "food" categories and
    // produced ordering findings against a category that does not exist.
    .filter(Boolean);
  const roleOf = (c) => {
    if (/side|extra|add[\s-]?on|topping|condiment/i.test(c)) return 'side';
    if (/drink|beverage|soda|juice|beer|wine|cocktail|seltzer|cider/i.test(c)) return 'drink';
    if (/dessert|sweet|ice cream/i.test(c)) return 'dessert';
    if (/merch|apparel|gift card|brewing gear|subscription|vessel/i.test(c)) return 'retail';
    return 'food';
  };
  // A taproom or brewery leads with its drinks list by design; the food-first
  // ordering rules below only describe food-led venues.
  const beverageLed = Boolean(manifest.beverage_led);
  const firstFood = renderedCats.findIndex((c) => roleOf(c) === 'food');
  const firstAccompaniment = renderedCats.findIndex((c) => roleOf(c) !== 'food');
  if (!beverageLed && firstFood > -1 && firstAccompaniment > -1 && firstAccompaniment < firstFood) {
    critical.push(
      `Menu ordering: "${renderedCats[firstAccompaniment]}" precedes food category "${renderedCats[firstFood]}"`,
    );
  }
  const drinkIdx = renderedCats.findIndex((c) => roleOf(c) === 'drink');
  const lastFood = renderedCats.map(roleOf).lastIndexOf('food');
  if (!beverageLed && drinkIdx > -1 && lastFood > -1 && drinkIdx < lastFood) {
    findings.push(`Drinks section appears before the last food category ("${renderedCats[lastFood]}")`);
  }

  // ── Unorderable rows must never render ────────────────
  if (/\b(?:out of stock|sold out|currently unavailable)\b/i.test(menuHtml)) {
    critical.push('Unavailable items rendered on the menu');
  }
  }
  // ── Combo validity: modifiers must fit the item ────────
  const badCombos = [];
  for (const m of menuHtml.matchAll(
    /data-item-name="([^"]+)"[^>]*data-item-category="([^"]*)"[^>]*data-item-modifiers="([^"]*)"/g,
  )) {
    const [, name, category, rawMods] = m;
    const mods = rawMods.replace(/&quot;/g, '"');
    const blob = `${name} ${category}`;
    const isBeverage = /\b(water|bottle|soda|coke|sprite|pepsi|juice|tea|coffee|beer|wine|seltzer|cider|cocktail|lemonade)\b/i.test(blob);
    const isSweet = /\b(dessert|cookie|cake|brownie|churro|ice cream|flan)\b/i.test(blob);
    if ((isBeverage || isSweet) && /"id":"(?:protein|toppings)"/.test(mods)) {
      badCombos.push(name);
    }
    if (/"id":"protein"/.test(mods) && /\b(turkey|ham|pavo|jam[oó]n)\s+(?:dinner|whole)\b/i.test(name)) {
      badCombos.push(name);
    }
  }
  if (badCombos.length) {
    critical.push(`Impossible modifier combinations: ${[...new Set(badCombos)].slice(0, 3).join(', ')}`);
  }

  // ── Copy freshness & composition checks (index) ───────
  const heroEyebrow = (indexHtml.match(/class="eyebrow"[^>]*>\s*([^<]+)/i) || [])[1] || '';
  if (/^authentic\s+\w+$/i.test(heroEyebrow.trim())) {
    critical.push(`Stale cuisine eyebrow: "${heroEyebrow.trim()}"`);
  }
  if (/authentic flavor in /i.test(indexHtml)) {
    critical.push('Stale about heading pattern: "Authentic flavor in …"');
  }
  if (/Customer Favorites/i.test(indexHtml)) {
    findings.push('Legacy "Customer Favorites" label still present');
  }

  // Featured item quality: reject qty/addon names in homepage menu cards
  const featuredNames = [
    ...indexHtml.matchAll(/data-item-name="([^"]+)"/g),
  ].map((m) => m[1]);
  const weakFeatured = featuredNames.filter((name) =>
    /^(?:only|extra|add)\b|^\d+\s+(?:jalape|onion|salsa)|chips?\s*(?:&amp;|&|and)\s*salsa|cup of salsa/i.test(
      name,
    ),
  );
  if (weakFeatured.length) {
    critical.push(`Weak featured items on homepage: ${weakFeatured.slice(0, 3).join(', ')}`);
  }

  // Hero lede and about teaser should not be identical
  const aboutTeaserP =
    (
      indexHtml.match(
        /about-teaser[\s\S]*?(?:<p[^>]*class="[^"]*ui-section-lede[^"]*"[^>]*>|<p>)([^<]+)/i,
      ) || []
    )[1] || '';
  const heroLede = (indexHtml.match(/hero[\s\S]*?class="lede[^"]*"[^>]*>\s*([^<]+)/i) || [])[1] || '';
  if (
    heroLede &&
    aboutTeaserP &&
    heroLede.replace(/\s+/g, ' ').trim().toLowerCase() === aboutTeaserP.replace(/\s+/g, ' ').trim().toLowerCase()
  ) {
    critical.push('Hero lead and about teaser reuse the same sentence');
  }

  const composition = (indexHtml.match(/data-composition="([^"]+)"/) || [])[1] || '';
  const hasMenuPreview = /menu-preview-block|featured-scroll-block|menu-preview-grid/.test(indexHtml);
  const sectionFingerprint = [
    /hero--/.test(indexHtml) && 'hero',
    /location-bar/.test(indexHtml) && 'location',
    /menu-preview-block|featured-scroll-block/.test(indexHtml) && 'menu',
    /taqueria-specialties/.test(indexHtml) && 'specialties',
    /about-teaser/.test(indexHtml) && 'about',
    /class="trust"/.test(indexHtml) && 'trust',
  ]
    .filter(Boolean)
    .join('+');

  const menuItems = brand.extraction?.menu_items_found || 0;
  const usp = brand.brand_entities?.usp || '';
  const menuVerification = landingOnly
    ? {
        passed: true,
        status: 'skipped',
        critical: [],
        warnings: [{ message: 'Menu verification skipped for phone-only landing' }],
      }
    : verifyMenu({ brand, manifest, menuHtml });
  fs.writeFileSync(
    path.join(DIST, 'menu-verification.json'),
    JSON.stringify(menuVerification, null, 2),
  );
  for (const issue of menuVerification.critical) {
    critical.push(`Menu verification: ${issue.message}`);
  }
  for (const issue of menuVerification.warnings) {
    findings.push(`Menu verification: ${issue.message}`);
  }

  if (!landingOnly) {
  // Ordering SPAs (OrderCounter et al.) are the venue's live price book. If we
  // reached one but still shipped a Weebly/aggregator menu, the guest sees
  // prices that don't match the register — block the build.
  const priceSource = brand.extraction?.menu_price_source || '';
  const contentHost = String(brand.extraction?.content_source_host || '').toLowerCase();
  const orderingHost = /ordercounter|toasttab|clover|square\.site|chownow|olo\.com/.test(
    contentHost,
  );
  if (
    orderingHost &&
    menuItems >= 5 &&
    priceSource &&
    !['ordering_app', 'html', 'vision'].includes(priceSource)
  ) {
    critical.push(
      `Menu prices came from "${priceSource}" while the venue runs an ordering app at ${contentHost} — live prices were not read`,
    );
  }

  // Reaching the real site but extracting nothing means something upstream
  // failed, not that the venue has no menu. Name which one: a venue whose menu
  // is only a photographed board needs the vision pass, and when that pass was
  // unavailable (no key, quota exhausted) calling it a parser regression sends
  // whoever reads this report looking in the wrong file.
  if (callToOrderMenu && brand.extraction?.primary_domain_reached) {
    const usage = brand.extraction?.api_usage || {};
    const boardOnlyMenu = (brand.brand_entities?.images || []).some((url) =>
      /menu/i.test(String(url)),
    );
    if (!usage.gemini && boardOnlyMenu) {
      critical.push(
        'Primary site reached but no menu items extracted — menu appears to be photographed boards and the vision pass did not run (check GEMINI_API_KEY / quota)',
      );
    } else if (!usage.gemini) {
      critical.push(
        'Primary site reached but no menu items extracted — the deterministic parser found nothing and the vision pass did not run (check GEMINI_API_KEY / quota)',
      );
    } else {
      critical.push('Primary site reached but no menu items extracted — menu parser regression');
    }
  }

  // Dish-card media must be exact dish evidence. Category art belongs once on
  // a section header and must never masquerade as every item in that section.
  const itemImageRows = [...menuHtml.matchAll(
    /data-item-name="([^"]+)"[\s\S]{0,800}?data-item-image="([^"]*)"[\s\S]{0,200}?data-item-image-provenance="([^"]*)"/g,
  )].map((m) => ({ name: m[1], image: m[2], provenance: m[3] }));
  const itemImages = itemImageRows.filter((row) => /^https?:/i.test(row.image)).map((row) => row.image);
  const nonDishRows = itemImageRows.filter((row) => row.image && row.provenance !== 'dish');
  if (nonDishRows.length) {
    critical.push(
      `Non-dish imagery used on item cards: ${nonDishRows.slice(0, 4).map((row) => row.name).join(', ')}`,
    );
  }

  const brandImages = brand.brand_entities?.images || [];
  const brandMenuSections = brand.brand_entities?.menu || brand.menu || [];
  const brandItemNames = brandMenuSections.flatMap((section) =>
    (section.items || []).map((item) => String(item.name || '')).filter(Boolean),
  );
  const cjkRatio = brandItemNames.length
    ? brandItemNames.filter((name) => /[\u3400-\u9fff]/.test(name)).length / brandItemNames.length
    : 0;
  const venueProfile = [
    brand.brand_entities?.name,
    brand.brand_entities?.usp,
    ...(brand.brand_entities?.services || []),
    brand.brand_entities?.about_story?.lead,
  ].join(' ');
  if (
    brandItemNames.length >= 8 &&
    cjkRatio >= 0.25 &&
    !/chinese|asian|szechuan|sichuan|cantonese|dim sum|noodle|ramen|thai|vietnamese|korean|japanese|sushi/i.test(
      venueProfile,
    )
  ) {
    critical.push('Menu language/cuisine conflicts with the verified venue profile');
  }
  const exactBrandItemImages = brandMenuSections
    .flatMap((section) => section.items || [])
    .filter((item) => item.image && item.image_source !== 'category')
    .map((item) => item.image);
  if (
    (brand.extraction?.menu_items_found || 0) >= 6 &&
    exactBrandItemImages.length >= 2 &&
    itemImages.length === 0 &&
    !callToOrderMenu
  ) {
    critical.push('Structured menu has exact dish photos but zero dish image associations');
  }
  if (itemImages.some((u) => /logo|favicon|sprite|weebly-logo/i.test(u))) {
    critical.push('Logo or chrome asset used as a menu dish image');
  }
  const imageOwners = new Map();
  for (const row of itemImageRows.filter((entry) => entry.image)) {
    const key = row.image.replace(/^https?:/i, '').replace(/\?.*$/, '').toLowerCase();
    if (!imageOwners.has(key)) imageOwners.set(key, []);
    imageOwners.get(key).push(row.name);
  }
  const unrelatedReuse = [];
  for (const names of imageOwners.values()) {
    if (names.length < 2) continue;
    const words = (name) =>
      name.toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !['with', 'style', 'plate'].includes(w)) || [];
    const base = words(names[0]);
    if (names.slice(1).some((name) => !words(name).some((word) => base.includes(word)))) {
      unrelatedReuse.push(names.join(' / '));
    }
  }
  if (unrelatedReuse.length) {
    critical.push(`One dish photo reused across unrelated items: ${unrelatedReuse.slice(0, 3).join('; ')}`);
  }
  }

  // Identity provenance: a site built from a search fallback may describe a
  // different restaurant entirely. Shipping that is worse than shipping nothing.
  if (brand.extraction && brand.extraction.identity_verified === false) {
    critical.push(
      `Identity unverified — primary domain (${brand.extraction.content_source_host || 'unknown'}) was never reached; content came from search fallback`,
    );
  }
  const brandAddress = brand.brand_entities?.contact?.address || '';
  const venueSource = brand.brand_entities?.venue_facts?.source_url || '';
  if (venueSource) {
    const nameTokens = String(brand.brand_entities?.name || '')
      .toLowerCase()
      .match(/[a-z0-9]{4,}/g) || [];
    const distinctive = nameTokens.filter(
      (t) => !['taqueria','tacos','restaurant','coffee','company','grill','cafe','shop','house','kitchen','brewing'].includes(t),
    );
    const sourcePath = venueSource.toLowerCase();
    if (distinctive.length && !distinctive.some((t) => sourcePath.includes(t))) {
      critical.push(`Venue facts sourced from unrelated page (${venueSource})`);
    }
  }
  if (brandAddress && /^\s*$/.test(brandAddress)) findings.push('Empty address string in brand data');
  if (usp && /contact-free|^\s*Q\)/i.test(usp)) critical.push('Invalid USP in brand data');
  const venueName = brand.brand_entities?.name || '';
  if (usp && isWeakCopy(usp, venueName) && allHtml.toLowerCase().includes(usp.toLowerCase().slice(0, 48))) {
    critical.push(`Unverified boilerplate USP must not ship (${usp.slice(0, 80)})`);
  }
  if (
    usp &&
    /\|\s*toast\b|location and ordering hours|^home\s*[-–]/i.test(usp) &&
    allHtml.toLowerCase().includes(usp.toLowerCase())
  ) {
    findings.push('Weak source-page title rendered as venue positioning');
  }

  // ── Deterministic source audit (runs with or without an API key) ──
  const pages = {
    'index.html': indexHtml,
    'menu.html': menuHtml,
    'about.html': aboutHtml,
    'contact.html': contactHtml,
  };
  if (cateringHtml) pages['catering.html'] = cateringHtml;
  for (const issue of auditMarkup(pages)) critical.push(`Markup: ${issue}`);
  for (const issue of auditCss(css)) critical.push(`CSS: ${issue}`);
  // Repetition is a copy-quality problem, not a broken build, so it is a
  // finding — visible always, and blocking under --strict.
  for (const issue of auditDuplicateCopy(pages)) findings.push(`Copy: ${issue}`);
  for (const issue of auditPrintedPagePlacement(pages)) findings.push(`Images: ${issue}`);

  // A wrong price is worse than a missing one, so this blocks the build.
  for (const issue of auditMenuPrices(pages)) critical.push(`Menu prices: ${issue}`);

  // Same standard for the money the cart quotes: menu prices are pre-tax unless
  // the venue says otherwise, so a bare "Total" is a wrong number, and any rate
  // we apply has to trace back to something the source actually stated.
  for (const issue of auditTaxPresentation(pages, brand)) critical.push(`Tax: ${issue}`);

  const aiOutcome = await callGeminiReview(
    buildReviewPayload({
      business: brand.brand_entities?.name,
      menu_items_found: menuItems,
      add_cart_buttons: addCartCount,
      menu_categories: categoryCount,
      usp: usp.slice(0, 200),
      contact: brand.brand_entities?.contact,
      pages: {
        'index.html': indexHtml,
        'menu.html': menuHtml,
        'about.html': aboutHtml,
        'contact.html': contactHtml,
      },
      css,
    }),
  );

  let geminiReview = null;
  if (aiOutcome.ran) {
    geminiReview = aiOutcome.review;
    // Model judgement is advisory. It surfaces real defects the static checks
    // miss, but it also flags runtime-filled templates and intentional copy
    // reuse, so a false positive must not be able to block a build on its own.
    // --strict escalates findings to failures, and --require-ai treats the
    // model as authoritative for builds that must be AI-verified.
    const escalate = requireAi;
    for (const issue of geminiReview.critical_issues || geminiReview.fixes || []) {
      const line = `Gemini: ${describeAiIssue(issue)}`;
      if (escalate && geminiReview.pass === false) critical.push(line);
      else findings.push(line);
    }
    for (const w of geminiReview.warnings || []) findings.push(`Gemini: ${describeAiIssue(w)}`);
  }

  // A review that never ran is an unknown, not a pass. This is a coverage gap
  // rather than a content finding, so it is tracked separately from `findings`
  // (which --strict enforces) and instead caps the score and shows up in the
  // report. --require-ai promotes it to a hard failure for customer-facing
  // builds, where shipping an unreviewed site is not acceptable.
  const aiReview = {
    ran: aiOutcome.ran,
    reason: aiOutcome.ran ? 'ok' : aiOutcome.reason,
    detail: aiOutcome.detail || '',
  };
  if (!aiOutcome.ran && requireAi) {
    critical.push(`AI review did not run (${aiOutcome.reason}) and --require-ai is set`);
  }

  const rawScore = Math.max(0, 100 - critical.length * 15 - findings.length * 4);
  const score = aiOutcome.ran ? rawScore : Math.min(rawScore, MAX_SCORE_WITHOUT_AI);
  const passed = critical.length === 0 && (!strict || findings.length === 0);

  const report = {
    passed,
    score,
    critical,
    findings,
    metrics: {
      add_cart_buttons: addCartCount,
      menu_categories: categoryCount,
      menu_items_found: menuItems,
      menu_images: itemImages.length,
      pages_present: REQUIRED_PAGES.filter((p) => fs.existsSync(path.join(DIST, p))).length + (cateringHtml ? 1 : 0),
      has_catering_page: Boolean(cateringHtml),
      composition,
      has_menu_preview: hasMenuPreview,
      section_fingerprint: sectionFingerprint,
      featured_count: featuredNames.length,
      page_plan: manifest.page_plan || [],
      menu_mode: manifest.menu_mode || '',
      menu_verification_passed: menuVerification.passed,
      menu_items_reconciled: menuVerification.summary.matched_items,
      menu_add_ons_verified: menuVerification.summary.source_add_ons,
      menu_modifier_groups_verified: menuVerification.summary.modifier_groups,
    },
    menu_verification: menuVerification,
    ai_review: aiReview,
    gemini_review: geminiReview,
    status: passed ? 'passed' : 'failed',
  };

  if (!jsonOnly) {
    console.log('[quality-gate] Running multipage quality review...');
    critical.forEach((c) => console.log(`  ✗ CRITICAL: ${c}`));
    findings.forEach((f) => console.log(`  ⚠ ${f}`));
    if (!critical.length && !findings.length) console.log('  ✓ All checks passed');
    console.log(
      aiReview.ran
        ? '[quality-gate] AI review: ran'
        : `[quality-gate] AI review: NOT RUN (${aiReview.reason}) — static checks only`,
    );
    console.log(`[quality-gate] Score: ${score}/100 — ${passed ? 'PASS' : 'FAIL'}`);
  }

  console.log(JSON.stringify(report));
  if (!passed) process.exit(1);
}

runGate().catch((err) => {
  console.error('[quality-gate] Error:', err.message);
  process.exit(1);
});
