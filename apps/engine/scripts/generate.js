#!/usr/bin/env node
/**
 * Autonomous Web Designer Engine — Multi-Page Site Generator (v4.0)
 */

const fs = require('fs');
const path = require('path');
const {
  organizeMenuSections,
  classifyMenuSize,
  sortCategoryEntries,
  groupByCategory,
  normalizeMenuItems,
  isDescriptionAsName,
  describeMenuItem,
  menuVariantParts,
  capitalizeFirst,
  extractProteinFromName,
  inferDefaultProteinChoice,
  selectFeaturedItems,
  isAddonOrCondiment,
  scoreFeatureableItem,
  categoryRole,
  splitLongItemName,
  priceValue,
} = require('./menu-organizer');
const { formatPrice, cartPriceValue } = require('./price-format');
const { resolveTaxPolicy } = require('./tax-policy');
const { probeVenueTax } = require('./tax-probe');
const { probeUxExperience } = require('./ux-probe');
const { resolveSiteDesign, planPages } = require('./layout-resolver');
const { resolvePalette } = require('./palette-engine');
const { planContent, isWeakCopy, hashSeed } = require('./content-planner');
const { createImagePlacementPlan } = require('./image-placements');
const {
  resolveCategoryKey,
  CATEGORY_FALLBACK_URLS,
} = require('./category-food-images');
const {
  buildTokenDeclarations,
  DEFAULT_PERSONA,
  DEFAULT_INTERACTION,
} = require('./design-tokens');
const ui = require('./component-library');
const { isRenderableCopy, isSourceCodeCopy } = require('./copy-sanitizer');
const { CopyLedger, dedupeAcrossPages } = require('./copy-ledger');

// Tracks every sentence rendered in this build so no slot repeats another.
const copyLedger = new CopyLedger();

const _usedDescriptions = new Map();

const ROOT = process.cwd();
const ENGINE_ROOT = path.resolve(__dirname, '..');

try {
  require('dotenv').config({ path: path.join(ENGINE_ROOT, '.env') });
} catch (_) {
  /* dotenv optional */
}

function isRestaurantCheckoutUrl(url) {
  return /\/api\/projects\/[^/]+\/checkout(?:\/|\?|$)/.test(String(url || ''));
}

function resolveStripeCheckoutUrl() {
  const candidates = [
    process.env.TABLR_CHECKOUT_URL,
    process.env.STRIPE_CHECKOUT_URL,
  ];
  for (const raw of candidates) {
    const url = String(raw || '').trim();
    if (isRestaurantCheckoutUrl(url)) return url;
  }
  // Never use STRIPE_PAYMENT_LINK here — that is Tablr's $250 build fee,
  // not restaurant-order checkout. Standalone engine runs stay on inquiry
  // until a restaurant checkout URL is passed in.
  return 'contact.html';
}

const stripeCheckoutUrl = resolveStripeCheckoutUrl();

const nichesConfig = JSON.parse(
  fs.readFileSync(path.join(ENGINE_ROOT, 'config', 'niches.json'), 'utf8'),
);
const NICHES = nichesConfig.niches;
const DEFAULT_NICHE = nichesConfig._meta.default_niche;

let brandData = {};
// Look for brand_colors.json in current working directory (job directory when called from server)
const brandJsonPath = path.join(process.cwd(), 'brand_colors.json');
if (fs.existsSync(brandJsonPath)) {
  try {
    brandData = JSON.parse(fs.readFileSync(brandJsonPath, 'utf8'));
    console.log('[✓] Loaded brand data from:', brandJsonPath);
    console.log('[tablr-progress] 64 Loaded your brand');
  } catch (err) {
    console.warn(
      '[!] Failed to parse brand_colors.json — using niche defaults.',
    );
  }
} else {
  console.warn(
    '[!] brand_colors.json not found in current directory. Using niche defaults.',
  );
}

function resolveNicheKey(data) {
  const candidate = (
    data.niche ||
    data.detected_industry ||
    DEFAULT_NICHE
  ).toLowerCase();
  return NICHES[candidate] ? candidate : DEFAULT_NICHE;
}
const nicheKey = resolveNicheKey(brandData);
const niche = NICHES[nicheKey];

const entities = brandData.brand_entities || {};
let contact = entities.contact || {};

const FISHERY_STATIC_MENU = (() => {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(ENGINE_ROOT, 'config', 'static-menus', 'grand-rapids-fishery.json'),
        'utf8',
      ),
    );
  } catch {
    return null;
  }
})();

const FISHERY_STATIC_USP =
  'Wyoming, MI fish fry on Byron Center Ave — call ahead for today\'s baskets, dinners, and pickup.';
const FISHERY_PHONE = '(616) 531-5590';
const FISHERY_HOURS =
  'Tue–Fri 11:00 AM – 8:30 PM; Sat 4:00 PM – 8:30 PM; Closed Sun–Mon';
const FISHERY_ADDRESS = '3645 Byron Center Ave SW, Wyoming, MI 49519';

function isFisheryVenueLock() {
  const extraction = brandData.extraction || {};
  const sourceSite = brandData.source_site || {};
  const venueFacts = entities.venue_facts || {};
  if (
    entities._static_menu === true ||
    entities._static_menu_slug === 'grand-rapids-fishery' ||
    extraction.static_menu === true ||
    extraction.static_menu_slug === 'grand-rapids-fishery' ||
    extraction.menu_price_source === 'static'
  ) {
    return true;
  }
  const blob = [
    entities._known_venue,
    entities._static_menu_slug,
    entities.name,
    process.env.BUSINESS_NAME,
    process.env.SOURCE_URL,
    process.env.TARGET_URL,
    brandData.source_url,
    brandData.requested_url,
    brandData.target_url,
    brandData.requested_domain,
    extraction.content_source_host,
    sourceSite.host,
    sourceSite.url,
    sourceSite.canonical_url,
    venueFacts.source_url,
    (entities.contact || {}).address,
    (entities.contact || {}).phone,
  ]
    .filter(Boolean)
    .join(' ');
  return /grand[\s-]*rapids[\s-]*fishery|the[\s-]*fishery[\s-]*2|singleplatform\.com\/the-fishery|3645[\s-]*byron|menus?\s+for\s+the[\s-]+fishery|\bthe[\s-]+fishery\b/i.test(
    blob,
  );
}

function scrubConflictingMenuSections(sections, subtypeHint = '') {
  const blob = [
    subtypeHint,
    entities._niche_hint || '',
    entities.name || '',
    process.env.BUSINESS_NAME || '',
    ...(sections || []).flatMap((s) => [
      s.category || '',
      ...((s.items || []).map((i) => i.name || '')),
    ]),
  ]
    .join(' ')
    .toLowerCase();
  const seafood =
    /seafood|fishery|fish\s*house|fish\s*fry|perch|walleye|smelt|by the pound/.test(
      blob,
    );
  if (!seafood) return sections || [];
  return (sections || [])
    .map((section) => {
      const cat = String(section.category || '');
      if (/\bpizzas?\b|calzone|stromboli/i.test(cat)) return null;
      const items = (section.items || []).filter((item) => {
        const name = String(item.name || '');
        return !/\bpizza\b|calzone|stromboli|margherita|pepperoni\s*pie/i.test(
          name,
        );
      });
      return items.length ? { ...section, items } : null;
    })
    .filter(Boolean);
}

const fisheryLocked = isFisheryVenueLock();
if (fisheryLocked) {
  entities._known_venue = entities._known_venue || 'The Grand Rapids Fishery';
  entities._niche_hint = 'seafood';
  entities._static_menu = true;
  entities.name = 'The Grand Rapids Fishery';
  entities.usp = FISHERY_STATIC_USP;
  entities.about_story = {
    lead:
      'The Grand Rapids Fishery is a seafood kitchen and market on Byron Center Ave SW in Wyoming, Michigan.',
    paragraphs: [
      'Regulars come for lunch baskets and fish dinners — smelt, ocean perch, walleye, catfish, and clam strips — with fries, rings, and house sauces made when you order.',
    ],
    highlights: ['Seafood lunch baskets', 'Fish dinners', 'Fish by the pound'],
  };
  const c = entities.contact || {};
  entities.contact = {
    ...c,
    phone: FISHERY_PHONE,
    address: FISHERY_ADDRESS,
    // Always overwrite — scraped aggregator hours have been wrong.
    hours: FISHERY_HOURS,
  };
  contact = entities.contact;
}

function fisheryPhoneDigits() {
  return String(resolvedContact?.phone || FISHERY_PHONE).replace(/\D/g, '');
}

function fisheryPhoneDisplay() {
  return String(resolvedContact?.phone || FISHERY_PHONE).trim() || FISHERY_PHONE;
}

function fisheryPhoneHref() {
  return `tel:${fisheryPhoneDigits()}`;
}

const extractedMenu = fisheryLocked && Array.isArray(FISHERY_STATIC_MENU)
  ? FISHERY_STATIC_MENU
  : scrubConflictingMenuSections(
      brandData.menu || entities.menu || [],
      entities._niche_hint || '',
    );
if (fisheryLocked) {
  brandData.menu = extractedMenu;
  entities.menu = extractedMenu;
}
const extractedImages = (entities.images || []).filter(Boolean);
const productImages = (entities.product_images || []).filter(Boolean);
const allSourceImages = [...extractedImages, ...productImages].filter(
  (url, index, arr) => arr.indexOf(url) === index,
);
const extractedTrustStats = entities.trust_stats || [];
// Scrub harvested stylesheet/script bodies before anything reads the story:
// the content planner, subtype detection and hero copy all consume these, so
// filtering at render time is too late.
const aboutStory = (() => {
  const raw = entities.about_story || {
    lead: '',
    paragraphs: [],
    highlights: [],
  };
  const paragraphs = (raw.paragraphs || []).filter((p) => !isSourceCodeCopy(p));
  const lead = isSourceCodeCopy(raw.lead)
    ? paragraphs.shift() || ''
    : raw.lead || '';
  return {
    ...raw,
    lead,
    paragraphs,
    highlights: (raw.highlights || []).filter((h) => !isSourceCodeCopy(h)),
  };
})();
const brandIntel = entities.brand_intel || {};
const imageRoles = entities.image_roles || {};
const extractedPalette = brandData.palette || {};

function detectVenueSubtype(blob) {
  const t = String(blob || '').toLowerCase();
  if (
    /\bbar\s*&\s*grill\b|\bsports\s*bar\b|\btavern\b|\bgastropub\b|\bgrill\b.*\bhappy hour\b|\bhappy hour\b.*\bgrill\b/.test(
      t,
    )
  ) {
    return 'pub';
  }
  if (
    /taqueria|taco|tacos|mexican|burrito|cantina|quesadilla|enchilada|caporal/.test(
      t,
    )
  ) {
    return 'mexican';
  }
  if (/sushi|sashimi|omakase|ramen|izakaya/.test(t)) return 'sushi';
  if (/pho|banh mi|vietnamese/.test(t)) return 'vietnamese';
  if (/thai|pad thai|tom yum/.test(t)) return 'thai';
  if (/indian|tandoor|curry|masala/.test(t)) return 'indian';
  if (/seafood|oyster|fish house|fishhouse|fishery|fish fry|fish dinner|by the pound|perch|walleye|smelt/.test(t))
    return 'seafood';
  if (
    /\bdiner\b|breakfast|pancake|brunch|omelet|omelette|gyro|biscuit|gravy/.test(
      t,
    ) &&
    !/coffee|espresso/.test(t)
  ) {
    return 'diner';
  }
  if (
    /coffee|roast|espresso|cafe|café|roasters/.test(t) &&
    !/taco|taqueria|mexican/.test(t)
  ) {
    return 'coffee';
  }
  if (
    /\bbrewery\b|\bbrewpub\b|taproom|\bbrewing company\b|\bbrewing co\b/.test(t)
  ) {
    return 'brewery';
  }
  if (/bbq|barbecue|smokehouse/.test(t)) return 'bbq';
  if (/bakery|bake|pastry|bread/.test(t)) return 'bakery';
  if (/pizza|pizzeria|trattoria/.test(t) && !/coffee|espresso/.test(t)) {
    return 'pizza';
  }
  return null;
}

function detectBrandSubtypeEarly(name, uspText, services, menuSections = []) {
  const menuBlob = (menuSections || [])
    .flatMap((s) =>
      (s.items || []).map((i) => `${i.name || ''} ${i.category || ''}`),
    )
    .join(' ')
    .toLowerCase();
  const blob =
    `${entities._niche_hint || ''} ${name} ${uspText} ${(services || []).join(' ')} ${menuBlob}`.toLowerCase();
  return detectVenueSubtype(blob);
}

const subtypeEarly = fisheryLocked
  ? 'seafood'
  : detectBrandSubtypeEarly(
      process.env.BUSINESS_NAME || entities.name || '',
      `${entities.usp || ''} ${aboutStory.lead || ''} ${(aboutStory.paragraphs || []).join(' ')}`,
      entities.services,
      extractedMenu,
    );
// Per-venue theme. Confident brand colors from the source win; otherwise the
// palette engine picks a cuisine-appropriate mood by seed + hue rotation so
// same-cuisine venues don't collapse to one hardcoded fallback color.
const paletteResolved = resolvePalette({
  subtype: subtypeEarly || 'default',
  businessName: process.env.BUSINESS_NAME || entities.name || '',
  salt: `${(extractedMenu || []).length}:${(allSourceImages || []).length}:${brandIntel.theme_notes || ''}`,
  extracted:
    brandData.extraction?.brand_color_found || brandIntel.theme_applied
      ? extractedPalette
      : {},
  sourceColors: brandData.source_colors || [],
  thirdParty: !!(brandData.source_site && brandData.source_site.is_third_party),
  usedGemini: !!(
    brandData.extraction?.used_gemini || brandIntel.theme_applied
  ),
});
const paletteTone = paletteResolved.tone || 'dark';
// Tax is only ever applied when the venue's own content states it; otherwise the
// cart shows a subtotal rather than a total it cannot honour. May be refreshed
// by an optional tax probe before pages are written.
let taxPolicy = resolveTaxPolicy(brandData);
let palette = {
  bg: paletteResolved.bg,
  surface: paletteResolved.surface,
  primary: paletteResolved.primary,
  accent: paletteResolved.accent,
  text: paletteResolved.text,
  muted: paletteResolved.muted,
  line: paletteResolved.line,
};

const businessName = (() => {
  if (fisheryLocked || entities._known_venue) {
    return entities._known_venue || 'The Grand Rapids Fishery';
  }
  let raw = (
    entities.name ||
    process.env.BUSINESS_NAME ||
    niche.label
  ).trim();
  raw = raw.replace(/^(?:online\s+)?menus?\s+for\s+/i, '').trim();
  // Last-line defense: marketplace chrome must never become the hero brand.
  if (
    /^(delivery|order|orders|order\.com|takeout|pickup|online ordering)$/i.test(
      raw,
    )
  ) {
    const fallback =
      brandData.site_intelligence?.clean_business_name ||
      brandData.requested_domain ||
      '';
    const fromDomain = String(fallback)
      .replace(/\.(com|net|org|biz)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (fromDomain && !/^(order|delivery)$/i.test(fromDomain)) {
      return fromDomain.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    return niche.label;
  }
  return raw || niche.label;
})();
const extractedUsp = isSourceCodeCopy(entities.usp) ? '' : entities.usp;
const usp = (
  fisheryLocked
    ? FISHERY_STATIC_USP
    : process.env.USP || extractedUsp || niche.hero.subheadline
).trim();
const isGenericUsp = !fisheryLocked && usp === niche.hero.subheadline;

function sanitizeCopy(text) {
  let t = String(text || '').trim();
  t = t.replace(/^URL Source:\s*https?:\/\/\S+\s*/i, '');
  t = t.replace(/^(?:Title|Markdown Content|Description|Warning):\s*/i, '');
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  t = t.replace(/<Base64-Image-Removed>/gi, '');
  t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
  t = t.replace(/#{1,6}\s*/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  if (t.length < 12 || /^(regular price|usd|login|register|checkout)/i.test(t))
    return '';
  if (
    /Server Error in|OrderCounter|Internal Server Error|exception occurred/i.test(
      t,
    )
  )
    return '';
  return t;
}

const cleanUsp = sanitizeCopy(usp) || sanitizeCopy(entities.usp) || '';

function secureAssetUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (u.startsWith('http://')) return `https://${u.slice(7)}`;
  return u;
}

function parsePhoneFromText(text) {
  const tel = String(text || '').match(
    /(?:Call\s+)?\[(\d{3})[\s.-](\d{3})[\s.-](\d{4})\]\(tel:(\d{10})\)/i,
  );
  if (tel) return `(${tel[1]}) ${tel[2]}-${tel[3]}`;
  const plain = String(text || '').match(
    /(?:\+1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/,
  );
  return plain ? plain[0].replace(/^\+1[\s.-]?/, '').trim() : '';
}

const venueFacts = entities.venue_facts || brandIntel.venue_facts || {};
const aboutTextBlob = [aboutStory.lead, ...(aboutStory.paragraphs || [])].join(
  ' ',
);

// Scrapes routinely drop URL fragments, CDN transform paths and stray markup
// into contact fields ("weDM/resize:fit:720:72" shipped as opening hours).
// Blank beats gibberish, so a value has to look like what it claims to be.
const CONTACT_JUNK =
  /https?:|\/\/|resize:|\bfit:\d|\.(?:jpg|jpeg|png|webp|gif|svg|css|js)\b|[<>{}]|&[a-z]+;|\bundefined\b|\[object/i;

function sanitizeHours(raw) {
  const value = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!value || value.length < 4 || value.length > 220) return '';
  if (CONTACT_JUNK.test(value)) return '';
  const hasDay =
    /\b(mon|tue|wed|thu|fri|sat|sun|daily|weekday|weekend|everyday|every day)/i.test(
      value,
    );
  const hasClock =
    /\b\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?|noon|midnight)\b/i.test(value);
  const hasRange = /\b\d{1,2}(?::\d{2})?\s*[–—-]\s*\d{1,2}(?::\d{2})?\b/.test(
    value,
  );
  const isClosed = /\bclosed\b|\bby appointment\b|\bopen 24\b/i.test(value);
  if (!hasClock && !hasRange && !isClosed) return '';
  // "wed" inside a word like "weDM" is not a weekday; require real time data
  // alongside the day token before trusting it.
  if (!hasDay && !hasClock && !hasRange) return '';
  return value;
}

function sanitizeAddress(raw) {
  const value = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!value || value.length < 8 || value.length > 200) return '';
  if (CONTACT_JUNK.test(value)) return '';
  if (!/\d/.test(value)) return '';
  return value;
}

function repairKnownContact(contact, businessName, requestedDomain = '') {
  const out = { ...contact };
  const addr = out.address || '';
  const phone = out.phone || '';

  // When we have a verified in-market address, reject phones from another state.
  const stateMatch = addr.match(/,\s*([A-Z]{2})\s+\d{5}/);
  const state = stateMatch ? stateMatch[1] : '';
  const phoneAc = (phone.match(/\((\d{3})\)/) || [])[1] || '';
  const miCodes = new Set([
    '231',
    '248',
    '269',
    '313',
    '517',
    '586',
    '616',
    '734',
    '810',
    '906',
    '947',
    '989',
  ]);
  if (state === 'MI' && phoneAc && !miCodes.has(phoneAc)) {
    out.phone = '';
  }
  if (
    state &&
    state !== 'MI' &&
    phoneAc &&
    miCodes.has(phoneAc) &&
    !/,\s*MI\b/.test(addr)
  ) {
    out.phone = '';
  }

  if (
    out.address &&
    /Ordering Hours|\(\d{3}\)\s*\d{3}-\d{4}/i.test(out.address)
  ) {
    const m = out.address.match(
      /\d{1,5}\s+[A-Za-z0-9\s.]+(?:Street|St\.?|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl)(?:\s+(?:NW|NE|SW|SE))?[^,]*,\s*[A-Za-z\s]+,\s*[A-Z]{2}\s+\d{5}/i,
    );
    if (m) out.address = m[0].trim();
  }
  return out;
}

const resolvedContact = repairKnownContact(
  {
    phone:
      venueFacts.phone ||
      contact.phone ||
      parsePhoneFromText(aboutTextBlob) ||
      parsePhoneFromText(entities.usp || usp) ||
      '',
    email: contact.email || venueFacts.email || '',
    address: sanitizeAddress(venueFacts.address || contact.address || ''),
    hours: sanitizeHours(contact.hours) || sanitizeHours(venueFacts.hours),
  },
  businessName,
  brandData.requested_domain || '',
);
if (fisheryLocked) {
  resolvedContact.phone = FISHERY_PHONE;
  resolvedContact.address = FISHERY_ADDRESS;
  resolvedContact.hours = FISHERY_HOURS;
}

function isGenericWelcome(text) {
  return /^Welcome to .+\.?$/i.test(String(text || '').trim());
}

function isDomainCopy(text) {
  const t = sanitizeCopy(text);
  if (!t) return false;
  if (/^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/i.test(t))
    return true;
  return /\.(weebly|wixsite|squarespace|wordpress|shopify)\./i.test(t);
}

function isNicheDefaultCopy(text) {
  const t = String(text || '').trim();
  return !!t && t === String(niche.hero.subheadline || '').trim();
}

function buildDisplayUsp(subtype) {
  // Prefer the slot planner when available; this remains a safe fallback.
  if (
    contentPlan?.heroLead &&
    !isJunkCopy(contentPlan.heroLead) &&
    !isNicheDefaultCopy(contentPlan.heroLead)
  ) {
    return contentPlan.heroLead;
  }
  if (
    cleanUsp &&
    !isGenericWelcome(cleanUsp) &&
    !isJunkCopy(cleanUsp) &&
    !isAggregatorCopy(cleanUsp) &&
    !isDomainCopy(cleanUsp) &&
    !isWeakCopy(cleanUsp, businessName) &&
    cleanUsp !== niche.hero.subheadline
  ) {
    return cleanUsp;
  }
  const storyLead = sanitizeCopy(aboutStory.lead || '');
  if (
    storyLead &&
    !isJunkCopy(storyLead) &&
    !isAggregatorCopy(storyLead) &&
    !isWeakCopy(storyLead, businessName)
  ) {
    return storyLead;
  }
  const loc = resolvedContact.address
    ? parseCityFromAddress(resolvedContact.address)
    : '';
  const place = loc ? ` in ${loc}` : '';
  const items = flattenMenuItems();
  const names = items.map((i) => String(i.name || '')).join(' ');
  const cats = items.map((i) => String(i.category || '')).join(' ');
  const blob = `${names} ${cats}`.toLowerCase();
  const breakfastLed = /\b(breakfast|omelette|omelet|pancake|toast|hash brown)\b/.test(blob);
  const featured = items
    .map((i) => i.name)
    .filter((n) => n && n.length > 2)
    .slice(0, 3);
  if (breakfastLed && featured.length >= 2) {
    return `${businessName} is a morning kitchen${place} — ${featured.slice(0, 2).join(', ')}${featured[2] ? `, and ${featured[2]}` : ''}, cooked to order.`;
  }
  if (breakfastLed) {
    return `${businessName} cooks breakfast${place} the way a diner should: eggs to order, omelettes, and toast that actually matters.`;
  }
  if (subtype === 'mexican') {
    return `${businessName} brings tacos, burritos, and plates made to order${place} — house salsas and seasoned meats, not a one-size-fits-all plate.`;
  }
  if (subtype === 'coffee') {
    return `${businessName} pours specialty coffee with care${place} — from single-origin cups to the daily ritual of a well-made drink.`;
  }
  if (subtype === 'pub') {
    const amenities = (venueFacts.amenities || []).slice(0, 2);
    const extra = amenities.length
      ? ` ${amenities.join(' and ')} on site.`
      : ' Cold drinks, a full kitchen, and a place to settle in after work.';
    return `${businessName} is a neighborhood bar and grill${place}.${extra}`;
  }
  if (subtype === 'seafood') {
    const fishy = featured.filter((n) =>
      /fish|shrimp|perch|walleye|smelt|clam|cod|scallop|oyster|crab|lobster|basket|seafood/i.test(
        n,
      ),
    );
    const names = (fishy.length >= 2 ? fishy : featured).slice(0, 3);
    if (names.length >= 2) {
      return `${businessName} fries lunch baskets and fish dinners${place} — ${names.slice(0, 2).join(', ')}${names[2] ? `, and ${names[2]}` : ''}, made to order.`;
    }
    return `${businessName} is a seafood kitchen${place} — fish baskets, dinners, and catches by the pound, fried fresh when you order.`;
  }
  return `${businessName} is a neighborhood kitchen${place} — dishes made to order with a clear point of view.`;
}

let contentPlan = null;
function ensureContentPlan() {
  if (contentPlan) return contentPlan;
  const items = flattenMenuItems();
  const featuredProbe = selectFeaturedItems(items, 6);
  const categories = [...new Set(items.map((i) => i.category).filter(Boolean))];
  contentPlan = planContent({
    businessName,
    subtype: siteConfig.subtype,
    address: primaryAddress(),
    phone: resolvedContact.phone,
    hours: resolvedContact.hours,
    usp: cleanUsp || usp,
    aboutStory,
    origins: brandIntel.origins || '',
    services: entities.services || entities.features || [],
    categories,
    signatureItems: featuredProbe,
    menuItemCount: items.length,
    yearStarted: venueFacts.year_started || venueFacts.founded || '',
  });
  // Scrub the planner's copy slots once, here, rather than at each of the
  // dozen places that read them. Cookie-consent boilerplate ("The technical
  // storage or access is strictly necessary…") was reaching the about teaser
  // and about body because a few consumers used these fields raw.
  for (const slot of [
    'heroLead',
    'aboutLead',
    'menuIntro',
    'menuTagline',
    'aboutHeading',
  ]) {
    if (
      contentPlan[slot] &&
      (isJunkCopy(contentPlan[slot]) ||
        isWeakCopy(contentPlan[slot], businessName))
    ) {
      contentPlan[slot] = '';
    }
  }
  // Apply planned eyebrow into hero config (overrides stale niche defaults)
  siteConfig.hero = {
    ...siteConfig.hero,
    eyebrow: contentPlan.heroEyebrow || siteConfig.hero.eyebrow,
  };
  return contentPlan;
}

let displayUsp = '';
function refreshDisplayUsp() {
  if (fisheryLocked) {
    displayUsp = FISHERY_STATIC_USP;
    return displayUsp;
  }
  ensureContentPlan();
  const planned = contentPlan.heroLead;
  // The niche default is a placeholder, not this venue's copy. When the planner
  // falls back to it, the subtype-aware line in buildDisplayUsp is more honest.
  const usable =
    planned && !isJunkCopy(planned) && !isNicheDefaultCopy(planned);
  const subtype =
    siteConfig.subtype ||
    (/fishery|seafood|perch|walleye|smelt/i.test(businessName) ? 'seafood' : '');
  displayUsp = usable ? planned : buildDisplayUsp(subtype);
  return displayUsp;
}
const contactEmail = (process.env.CONTACT_EMAIL || contact.email || '').trim();

function isPlaceholderEmail(email) {
  return (
    !email ||
    /hello@domain\.com|example\.com|you@|email@|ordercounter\.com|weebly\.com|shopify\.com|allmenus\.com|hubbiz\.com|grubhub\.com|doordash\.com|ubereats\.com|hello@www\.|menupages\.com/i.test(
      email,
    )
  );
}

function displayContactEmail() {
  const email = (contact.email || contactEmail || '').trim();
  return isPlaceholderEmail(email) ? '' : email;
}
const formspreeHash = (process.env.FORMSPREE_HASH || '').trim();

function detectBrandSubtype() {
  const blob =
    `${entities._niche_hint || ''} ${businessName} ${cleanUsp || usp} ${(entities.services || []).join(' ')} ${aboutStory.lead || ''} ${(aboutStory.paragraphs || []).join(' ')} ${JSON.stringify(venueFacts.happy_hour || {})} ${(venueFacts.amenities || []).join(' ')}`.toLowerCase();
  return detectVenueSubtype(blob);
}

const siteConfig = (() => {
  const subtype = fisheryLocked ? 'seafood' : detectBrandSubtype();
  const profiles = niche.subtype_profiles || {};
  const profile = subtype && profiles[subtype] ? profiles[subtype] : {};
  return {
    profile,
    fonts: { ...niche.fonts, ...(profile.fonts || {}) },
    hero: { ...niche.hero, ...(profile.hero || {}) },
    reservation: { ...niche.reservation, ...(profile.reservation || {}) },
    contact: { ...(niche.contact || {}), ...(profile.contact || {}) },
    menu_label: profile.menu_label || niche.menu_label || 'Menu',
    section_titles: niche.section_titles,
    subtype: subtype || 'default',
    layout: 'classic',
    layoutVariant: 'a',
    heroStyle: 'cinematic',
    menuMode: 'cards',
    homeSections: ['hero', 'trust', 'featured'],
    menuCategoryOrder: null,
    tokens: { radius: '14px', maxw: '1180px', density: 'balanced' },
  };
})();

console.log('[DEBUG] Brand data loaded:', {
  hasBrandData: Object.keys(brandData).length > 0,
  entities: Object.keys(entities),
  extractedPalette: Object.keys(extractedPalette),
  businessName,
  usp,
  niche: nicheKey,
});

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Normalize scraped prices so display never becomes `$$12.00`. */

function titleCase(text) {
  return text.replace(
    /\w\S*/g,
    (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
  );
}

function cleanServiceTitle(raw) {
  let t = String(raw).replace(/\s+/g, ' ').trim();
  t = t.split(/[—–\-:|.]/)[0].trim();
  const words = t.split(' ');
  if (words.length > 6) t = words.slice(0, 6).join(' ');
  return titleCase(t);
}

// Amenity/service vocabulary. Anything outside this is treated as menu copy,
// never as a service card, so a taqueria can't advertise a sommelier list.
const SERVICE_TERMS = [
  {
    re: /\bdine[\s-]?in\b/i,
    title: 'Dine In',
    desc: 'Room to sit down and eat while it is still hot.',
  },
  {
    re: /\b(?:take[\s-]?out|takeaway|to[\s-]?go|pick[\s-]?up|pickup)\b/i,
    title: 'Takeout',
    desc: 'Order ahead and grab it at the counter without waiting.',
  },
  {
    re: /\bcurbside\b/i,
    title: 'Curbside Pickup',
    desc: 'Stay in the car — we bring the order out to you.',
  },
  {
    re: /\bdeliver(?:y|s)?\b/i,
    title: 'Delivery',
    desc: 'Delivered to your door across the surrounding neighborhoods.',
  },
  {
    re: /\bcater(?:ing)?\b/i,
    title: 'Catering',
    desc: 'Large-format trays and party orders for groups of any size.',
  },
  {
    re: /\b(?:order online|online order(?:ing)?)\b/i,
    title: 'Online Ordering',
    desc: 'Build your order online and pay before you arrive.',
  },
  {
    re: /\bprivate (?:event|dining|party|room)|banquet\b/i,
    title: 'Private Events',
    desc: 'Book the room for celebrations, meetings, and group dinners.',
  },
  {
    re: /\breservations?\b/i,
    title: 'Reservations',
    desc: 'Reserve a table ahead of time for busy nights.',
  },
  {
    re: /\b(?:patio|outdoor seating)\b/i,
    title: 'Patio Seating',
    desc: 'Outdoor tables for the months that allow it.',
  },
  {
    re: /\b(?:full bar|bar service|cocktails?)\b/i,
    title: 'Full Bar',
    desc: 'Beer, cocktails, and something cold alongside the food.',
  },
  {
    re: /\bhappy hour\b/i,
    title: 'Happy Hour',
    desc: 'Weekday specials on drinks and shareable plates.',
  },
  {
    re: /\bgift cards?\b/i,
    title: 'Gift Cards',
    desc: 'Give a gift card to someone who already knows this place.',
  },
  {
    re: /\bfood truck\b/i,
    title: 'Food Truck',
    desc: 'Catch the truck around town for events and pop-ups.',
  },
  {
    re: /\bwholesale\b/i,
    title: 'Wholesale',
    desc: 'Bulk supply for cafes, offices, and retail partners.',
  },
  {
    re: /\b(?:classes|tastings?|tours?)\b/i,
    title: 'Tastings & Classes',
    desc: 'Hands-on sessions and guided tastings hosted on site.',
  },
  {
    re: /\b(?:ship(?:ping)?|nationwide)\b/i,
    title: 'Shipping',
    desc: 'Packed and shipped so you can order from anywhere.',
  },
];

const DISH_LIKE_LABEL =
  /\b(taco|burrito|quesadilla|torta|tostada|nacho|tamale|enchilada|fajita|gordita|flauta|alambre|pizza|burger|sandwich|wing|rib|brisket|sushi|roll|pho|noodle|curry|latte|espresso|croissant|bagel|donut|pastry|salad|soup|bowl|plate|combo|dinner|breakfast|special)\b/i;

const GENERIC_LABEL =
  /^(?:featured items?|features?|menu|our menu|full menu|specials?|popular|new|more|home|order|shop|about|contact|hours|location)$/i;

// Section headings scraped alongside real service/dish labels.
const SECTION_HEADING_LABEL =
  /^(?:what we (?:make|do|serve)|our (?:story|menu|food|team|place)|find us|come see us|what people say|the story|reviews?|gallery|catering|see the full menu|ready to order)\b/i;

/**
 * Split scraped "services" into genuine amenities and menu-specialty hints.
 * Venues frequently expose their featured-dish rail through the same markup as
 * their service list, so the dish-like entries are the best specialty signal.
 */
function classifyServiceStrings(raw) {
  const services = [];
  const dishHints = [];
  for (const entry of raw || []) {
    const text = String(entry || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text.length < 3 || text.length > 60) continue;
    if (GENERIC_LABEL.test(text) || SECTION_HEADING_LABEL.test(text)) continue;
    const match = SERVICE_TERMS.find((s) => s.re.test(text));
    if (match && !DISH_LIKE_LABEL.test(text)) {
      if (!services.some((s) => s.title === match.title)) {
        services.push({ title: match.title, desc: match.desc });
      }
      continue;
    }
    if (DISH_LIKE_LABEL.test(text) || text === text.toUpperCase()) {
      dishHints.push(text.toLowerCase());
    }
  }
  return { services, dishHints };
}

let _serviceSplit = null;
function serviceSplit() {
  if (!_serviceSplit) {
    _serviceSplit = classifyServiceStrings(
      entities.services || entities.features || [],
    );
  }
  return _serviceSplit;
}

function signatureHints() {
  return serviceSplit().dishHints;
}

/**
 * Pick homepage-worthy dishes, biased toward what this venue actually
 * promotes on its own site.
 */
function pickFeatured(items, limit = 4) {
  let subtype = 'default';
  try {
    subtype = siteConfig.subtype || 'default';
  } catch {
    // Called during profile detection, before siteConfig resolves.
  }
  const confidence = getOrganizedMenu().confidence || {};
  if (confidence.level === 'none' || confidence.level === 'low') return [];
  return selectFeaturedItems(items, limit, {
    ctx: {
      signatureHints: signatureHints(),
      subtype,
      beverageLed: Boolean(confidence.beverageLed),
    },
  });
}

function buildServices() {
  const { services } = serviceSplit();
  if (services.length >= 2) return services;
  // No verifiable amenities: fall back to niche defaults only when the venue
  // profile actually supports them, otherwise the caller skips the section.
  return services;
}

function loadComponent(type, name = 'default') {
  const p = path.join(
    ENGINE_ROOT,
    'templates',
    'components',
    type,
    `${name}.html`,
  );
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

const VENUE_IMAGE_HINTS = [
  'storefront',
  'exterior',
  'building',
  'facade',
  'interior',
  'location',
  'venue',
  'dining',
  'restaurant',
  'cafe',
  'bar',
  'kitchen',
  'patio',
  'entrance',
  'shop',
  'store',
  'roastery',
  'gallery',
  'ambiance',
  'space',
];
const PRODUCT_MARKETING_HINTS = [
  'origin',
  'farm',
  'harvest',
  'region',
  'variety',
  'process',
  'label',
  'website_banner',
  'product',
  'pdp',
  'merch',
  'category_',
  'categories_',
  'equipment',
  'subscription',
  'apparel',
  'mobile_',
  'thumbnail',
  'preview',
];

function isLogoUrl(url) {
  return /logo|favicon|sprite|icon|horizontal_200x|200x\.png|brand-mark|horizontal\.png|qr[_-]?code|qrcode|provided_by|singleplatform|attribution/i.test(
    url || '',
  );
}

function isCategoryGraphicUrl(url) {
  return /category_|categories_|_50x|_100x|preview_images|thumbnail/i.test(
    url || '',
  );
}

function isOriginBannerUrl(url) {
  const lower = (url || '').toLowerCase();
  if (VENUE_IMAGE_HINTS.some((h) => lower.includes(h))) return false;
  return PRODUCT_MARKETING_HINTS.some((h) => lower.includes(h));
}

function isVenueImageUrl(url) {
  if (!url || isLogoUrl(url)) return false;
  const lower = (normalizeShopifyImageUrl(url) || url).toLowerCase();
  if (PRODUCT_MARKETING_HINTS.some((h) => lower.includes(h))) {
    if (!VENUE_IMAGE_HINTS.some((h) => lower.includes(h))) return false;
  }
  return (
    VENUE_IMAGE_HINTS.some((h) => lower.includes(h)) || scoreImageUrl(url) > 10
  );
}

function scoreImageUrl(url) {
  const u = normalizeShopifyImageUrl(url) || url;
  if (!u || !isImageUrl(u)) return -99;
  const lower = u.toLowerCase();
  let score = 0;
  const dim = lower.match(/_(\d+)x/);
  if (dim) score += Math.min(parseInt(dim[1], 10), 1200) / 40;
  if (/_100x|_50x|mobile_|-mobile/.test(lower)) score -= 14;
  if (VENUE_IMAGE_HINTS.some((h) => lower.includes(h))) score += 18;
  if (PRODUCT_MARKETING_HINTS.some((h) => lower.includes(h))) score -= 12;
  if (isCategoryGraphicUrl(lower)) score -= 16;
  if (/preview_images|thumbnail|\.thumbnail\./.test(lower)) score -= 20;
  if (
    /website_banner/.test(lower) &&
    !VENUE_IMAGE_HINTS.some((h) => lower.includes(h))
  )
    score -= 6;
  if (/checkle\.com|cloudfront\.net\/restaurants/i.test(lower)) score += 14;
  return score;
}

function scoredImages(urls) {
  return urls
    .map((u) => normalizeShopifyImageUrl(u) || u)
    .filter((u) => u && isImageUrl(u) && !isLogoUrl(u))
    .map((u) => ({ url: u, score: scoreImageUrl(u) }))
    .sort((a, b) => b.score - a.score);
}

function rankedImages() {
  const merged = [...extractedImages, ...productImages].filter(
    (u) => u && !isLogoUrl(u),
  );
  const seen = new Set();
  const unique = [];
  for (const u of merged) {
    const norm = normalizeShopifyImageUrl(u) || u;
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      unique.push(norm);
    }
  }
  return scoredImages(unique).map((x) => x.url);
}

function isRetailProductCopy(text) {
  const t = sanitizeCopy(text);
  if (!t) return false;
  return (
    /mix yourself at home|recipe card|contains alcohol|must be 21 or over|id will be checked upon pick up/i.test(
      t,
    ) ||
    (/margarita|tequila|curacao|orange liqueur/i.test(t) &&
      /mix|bottle|purchase|pick up/i.test(t))
  );
}

/**
 * Inline <style>/<script> bodies that a scraper harvested as prose.
 *
 * Site builders (Weebly/Square, Wix) emit large inline blocks whose text nodes
 * read as paragraphs to a text extractor, so a venue's hero lede became a
 * literal `@font-face { ... }` rule. No human copy contains these constructs.
 */
function isJunkCopy(text) {
  const t = sanitizeCopy(text);
  if (!t) return true;
  // Fail closed: a string only renders if it positively reads as prose. This
  // is what stops unforeseen inline script/style shapes, rather than matching
  // against a list of code patterns someone thought to write down.
  if (!isRenderableCopy(t) || isSourceCodeCopy(text)) return true;
  if (isWeakCopy(t, businessName)) return true;
  if (/^Welcome to .+\.?$/i.test(t)) return true;
  if (
    /URL Source:|Server Error in|OrderCounter|Internal Server Error|Target URL returned error/i.test(
      t,
    )
  ) {
    return true;
  }
  if (
    /The resource you are looking for has been removed|temporarily unavailable/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/contact-free delivery|provides contact-free|^Q\)/i.test(t)) {
    return true;
  }
  if (
    /performing security verification|security verification|just a moment|checking your browser|cloudflare|cf-browser-verification/i.test(
      t,
    )
  ) {
    return true;
  }
  if (
    /technical storage or access|cookie consent|manage consent|consent preferences|legitimate purpose of storing|not requested by the subscriber|used exclusively for statistical|internet service provider|gdpr|accept deny|view preferences|save preferences/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/google\.com\/maps|data=!4m|@\d+\.\d+\s*,\s*-?\d+\.\d+/i.test(t)) {
    return true;
  }
  if (
    /Call\s+\d{3}[\s.-]?\d{3}[\s.-]?\d{4}\d{1,5}\s+\d+\s+\w+\s+Street/i.test(t)
  ) {
    return true;
  }
  if (
    /\* (?:FEATURED|SEARCH|SHOP|ABOUT) \*|ECOMMERCE SOFTWARE BY SHOPIFY|ALL RIGHTS RESERVED/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/^\s*-\s*(?:SEARCH|CONTACT|PRIVACY|TERMS)/i.test(t)) {
    return true;
  }
  if ((t.match(/\*/g) || []).length >= 4) return true;
  if (/\[\]\(https?:\/\//i.test(t)) return true;
  if (isAggregatorCopy(t)) return true;
  if (isDomainCopy(t)) return true;
  if (/\\\\.*\$\d|^\s*-\s*\\\\|TACO\s+[A-Z]+\s*\\\\/i.test(t)) return true;
  if (isRetailProductCopy(t)) return true;
  return false;
}

function isAggregatorCopy(text) {
  const t = sanitizeCopy(text);
  if (!t) return false;
  return (
    /offered in a|no-frills|counter service|menu prices|highly rated for|known for its|snug,\s*no-frills|yelp\.com|tripadvisor|grubhub|doordash|ubereats|menupages|menucollectors|allmenus\.com|hubbiz\.com|hub\.biz/i.test(
      t,
    ) ||
    /^\w[\w\s]{0,40} staples from .+ offered in/i.test(t) ||
    /menu\s*[–-]\s*\w+\s+\w{2}\s+\d{5}/i.test(t) ||
    /through online ordering,\s*we connect/i.test(t) ||
    /explore restaurants near you/i.test(t) ||
    /free shipping|congratulations! your order|technologies like|manage consent|cookie consent/i.test(
      t,
    ) ||
    /^\*Events:|booking a group party|pickup location|select a pickup time/i.test(
      t,
    ) ||
    /^[a-z0-9.-]+\.(weebly|wixsite|com)(?:\s|$)/i.test(t) ||
    /^Warm, sensory, confident/i.test(t)
  );
}

function isMenuBoardImage(url) {
  const lower = (url || '').toLowerCase();
  if (/weebly-logo|footer-toast|logo-blue|favicon|sprite|icon/.test(lower))
    return false;
  if (/\/menu\/items?\//.test(lower)) return false;
  const file = lower.split('?')[0].split('/').pop() || '';
  const fileSpaced = file.replace(/[+_-]+/g, ' ');
  if (
    /menu[-_]?(?:taco|burrito|quesadilla|torta|nacho|drink|agua|side|dessert|pizza|burger|coffee|salad)s?\.(?:png|jpe?g|webp)$/i.test(
      file,
    )
  ) {
    return false;
  }
  if (/uploads\/.+_orig\.(png|jpe?g|webp)/i.test(lower)) return true;
  if (
    /\bmenu\b/.test(fileSpaced) &&
    /\bpage\b/.test(fileSpaced) &&
    /\.(png|jpe?g|webp)/i.test(lower)
  ) {
    return true;
  }
  return (
    /menu[-_]?(?:board|page|scan|\d)/i.test(file) &&
    /\.(png|jpe?g|webp)/i.test(file)
  );
}

function isVisualImageUrl(url) {
  return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url || '');
}

let imagePlan = null;
// Declared alongside the plan it derives from: pages are assembled at module
// scope, so state declared next to the board helpers below would still be in
// its temporal dead zone when the about page asks for its printed page.
let boardClaimState = null;

function initImagePlacementPlan() {
  const items = flattenMenuItems();
  const imageMeta = entities.image_meta || {};
  const org = getOrganizedMenu();
  const categoryImages = {};
  for (const section of org.categories || []) {
    if (section.category && section.image)
      categoryImages[section.category] = section.image;
  }
  Object.assign(categoryImages, org.categoryImages || {});
  imagePlan = createImagePlacementPlan({
    allSourceImages: [...allSourceImages],
    imageRoles,
    imageMeta,
    allowedCheckleAlbums: entities.allowed_checkle_albums || [],
    businessName,
    menuItems: items,
    categoryImages,
    subtype: siteConfig.subtype,
    helpers: {
      isMenuBoardImage,
      isLogoUrl,
      isVenueImageUrl,
      isProductUrl,
      normalizeShopifyImageUrl,
      secureAssetUrl,
      slugifyName,
      imageMatchesItem,
      scoreImageUrl,
    },
  });
}

function pickHeroImage() {
  const planned = imagePlan?.getHeroImage();
  if (
    planned &&
    !isNonEditorialAsset(planned) &&
    !isLogoUrl(planned) &&
    !isMenuBoardImage(planned)
  )
    return planned;
  const role = normalizeShopifyImageUrl(imageRoles.hero);
  if (role && !isNonEditorialAsset(role) && isVenueImageUrl(role)) return role;
  const ranked = scoredImages(allSourceImages).filter(
    (x) =>
      !isNonEditorialAsset(x.url) &&
      !isLogoUrl(x.url) &&
      !isMenuBoardImage(x.url) &&
      !/preview_images|thumbnail|category_|categories_|\/pdp_|_pdp_|_8oz_/i.test(
        x.url,
      ),
  );
  const building = ranked.find((x) => isVenueImageUrl(x.url));
  if (building) return building.url;
  const nonOrigin = ranked.find((x) => !isOriginBannerUrl(x.url));
  return nonOrigin?.url || role || ranked[0]?.url || '';
}

function sameImage(a, b) {
  // Compare after resolution normalization so a 720px and 1400px render of the
  // same photo is recognised as one image.
  const na = upgradeImageQuality(a) || normalizeShopifyImageUrl(a) || a || '';
  const nb = upgradeImageQuality(b) || normalizeShopifyImageUrl(b) || b || '';
  if (!na || !nb) return false;
  return na.replace(/^https?:/i, '') === nb.replace(/^https?:/i, '');
}

function pickHeroVisualImage() {
  const hero = pickHeroImage();
  const ranked = scoredImages(allSourceImages).filter(
    (x) =>
      !sameImage(x.url, hero) && !isLogoUrl(x.url) && isVisualImageUrl(x.url),
  );
  const interior = ranked.find((x) =>
    /interior|roast|bar|espresso|journal|cafe/.test(x.url),
  );
  if (interior) return interior.url;
  const origin = ranked.find((x) => isOriginBannerUrl(x.url));
  if (origin) return origin.url;
  const nonOrigin = ranked.find((x) => !isOriginBannerUrl(x.url));
  return nonOrigin?.url || '';
}

function pickAboutImage() {
  if (imagePlan?.getAboutImage()) return imagePlan.getAboutImage();
  const hero = pickHeroImage();
  const role = normalizeShopifyImageUrl(imageRoles.about);
  if (
    role &&
    !sameImage(role, hero) &&
    !isLogoUrl(role) &&
    !isMenuBoardImage(role)
  ) {
    return role;
  }
  const ranked = scoredImages(allSourceImages).filter(
    (x) =>
      !sameImage(x.url, hero) &&
      !isLogoUrl(x.url) &&
      !isMenuBoardImage(x.url) &&
      isVisualImageUrl(x.url),
  );
  const story = ranked.find(
    (x) =>
      isVenueImageUrl(x.url) ||
      isOriginBannerUrl(x.url) ||
      /roast|team|interior|journal|process|storefront|exterior|dining/.test(
        x.url,
      ),
  );
  if (story) return story.url;
  const fallback = ranked.find((x) => !isMenuBoardImage(x.url));
  return fallback?.url || '';
}

function isProductUrl(url) {
  return /\/products\/|product-thumb|variant/i.test(url || '');
}

function isAmbianceUrl(url) {
  if (isLogoUrl(url) || isProductUrl(url)) return false;
  return isVenueImageUrl(url);
}

function heroBackgroundImage() {
  const hero = pickHeroImage();
  if (
    !hero ||
    isNonEditorialAsset(hero) ||
    isLogoUrl(hero) ||
    isMenuBoardImage(hero)
  )
    return '';
  return upgradeImageQuality(hero) || hero;
}

function heroVisualImage() {
  const planned = imagePlan?.getHeroVisualImage();
  if (planned) return upgradeImageQuality(planned) || planned;
  const visual = pickHeroVisualImage();
  const hero = pickHeroImage();
  if (!visual || sameImage(visual, hero)) return '';
  return upgradeImageQuality(visual) || visual;
}

// Vector marks, accessibility widgets and tracking pixels are never editorial.
function isNonEditorialAsset(url) {
  const u = String(url || '').toLowerCase();
  if (!u) return true;
  if (/\.svg(\?|$)/.test(u)) return true;
  if (
    /userway|accessib|cookieyes|onetrust|gravatar|googletagmanager|facebook\.com\/tr/.test(
      u,
    )
  )
    return true;
  if (
    /\b(?:sprite|icon|favicon|badge|widget|placeholder|spacer|pixel)\b/.test(u)
  )
    return true;
  if (
    /logo|wordmark|brandmark|-mark[-_.]|qr[_-]?code|qrcode|provided_by|singleplatform|attribution/.test(
      u,
    )
  )
    return true;
  if (
    /order\.com\/(?:assets|img)|hubbiz\.(?:net|com)\/images|lettuce|arugula|\/leaf[-_/]|garnish/.test(
      u,
    )
  )
    return true;
  return false;
}

function aboutImage() {
  const hero = pickHeroImage();
  const visual = heroVisualImage();
  const usable = (url) =>
    url &&
    !isNonEditorialAsset(url) &&
    !isLogoUrl(url) &&
    !isMenuBoardImage(url);
  const editorial = (url) => usable(url) && isVisualImageUrl(url);
  const isNew = (url) => !sameImage(url, hero) && !sameImage(url, visual);

  const picked = pickAboutImage();
  if (editorial(picked) && isNew(picked))
    return upgradeImageQuality(picked) || picked;

  const ranked = scoredImages(allSourceImages);
  // Prefer art that isn't already doing a job elsewhere on the site.
  const reserved = new Set(
    (imagePlan?.getReservedUrls?.() || []).map(
      (u) => upgradeImageQuality(u) || u,
    ),
  );
  const unclaimed = (url) => !reserved.has(upgradeImageQuality(url) || url);

  const best =
    ranked.find((x) => editorial(x.url) && isNew(x.url) && unclaimed(x.url)) ||
    ranked.find((x) => editorial(x.url) && isNew(x.url));
  if (best) return upgradeImageQuality(best.url) || best.url;

  // A dish photo beats an empty story page even if it isn't a venue shot.
  const anyNew =
    ranked.find((x) => usable(x.url) && isNew(x.url) && unclaimed(x.url)) ||
    ranked.find((x) => usable(x.url) && isNew(x.url));
  if (anyNew) return upgradeImageQuality(anyNew.url) || anyNew.url;

  // Only one usable photo exists: reuse it rather than leaving the story page
  // bare. The stacked layout renders it as a banner, not a full-height crop.
  if (usable(picked) && !isNonEditorialAsset(picked))
    return upgradeImageQuality(picked) || picked;
  if (usable(hero) && !isNonEditorialAsset(hero))
    return upgradeImageQuality(hero) || hero;
  const stock = stockStoryImage();
  if (stock) return stock;
  return '';
}

function stockStoryImage() {
  // Aggregator-only venues (Order.com, Hubbiz, …) often ship zero venue photos
  // or only marketplace chrome (lettuce icons). Use cuisine editorial stills.
  const subtype = siteConfig.subtype || subtypeEarly || '';
  const seed = Math.abs(
    [...String(businessName || 'venue')].reduce(
      (n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0,
      7,
    ),
  );
  // Verified Unsplash photo IDs (fish fry / plated seafood / fish market).
  const banks = {
    seafood: [
      'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1559339352-11d035aa65de?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1615141982883-c7ad0e69fd62?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1579631542720-3a87827180b5?auto=format&fit=crop&w=1600&q=80',
    ],
    pub: [
      'https://images.unsplash.com/photo-1514933651103-005eec06c04b?auto=format&fit=crop&w=1600&q=80',
    ],
    mexican: [
      'https://images.unsplash.com/photo-1565299585323-38d6b0865b47?auto=format&fit=crop&w=1600&q=80',
    ],
  };
  const pool = banks[subtype] || banks.seafood;
  if (!pool?.length) return '';
  const thirdParty = !!(brandData.source_site && brandData.source_site.is_third_party);
  const usableSource = (allSourceImages || []).filter(
    (u) =>
      u &&
      !isLogoUrl(u) &&
      !isNonEditorialAsset(u) &&
      !/lettuce|arugula|order\.com\/assets|hubbiz\.net\/images/i.test(u),
  );
  const thin = usableSource.length < 2;
  if (!thirdParty && !thin) return '';
  return pool[seed % pool.length];
}

function stockVenueImage() {
  return stockStoryImage();
}

function isValidMenuItem(item) {
  const name = (item.name || '').trim();
  if (
    name.length < 3 ||
    /regular price|subtotal|your cart|checkout|\*\*/i.test(name)
  ) {
    return false;
  }
  if (/^image\s*\d+$/i.test(name) || /^gift\s*cards?$/i.test(name))
    return false;
  // Long "Dish, ingredient, ingredient" names are split by the organizer, so
  // judge them on the dish portion rather than rejecting them outright.
  if (isDescriptionAsName(splitLongItemName(name).name)) return false;
  if (
    /^served with /i.test(name) ||
    /menu prices|menu –|\(\d{3}\)\s*\d{3}-\d{4}/i.test(name)
  )
    return false;
  if (/^!\[|!\[image/i.test(name)) return false;
  if (/usd\s*\$|cart\s*\(0\)/i.test(item.category || '')) return false;
  const price = priceValue(item.price);
  const desc = String(item.desc || '').trim();
  if (item.market_price) return true;
  if (price && (price <= 0 || price > 5000)) return false;
  if (price === 1 && !/gift/i.test(name)) return false;
  if ((!price || price <= 0) && desc.length < 18) return false;
  return true;
}

let _organizedMenu = null;
function getOrganizedMenu() {
  if (_organizedMenu) return _organizedMenu;
  const rawSections = extractedMenu
    .filter(
      (s) => s.category && !/usd|cart|checkout|currency/i.test(s.category),
    )
    .map((s) => ({
      category: s.category,
      desc: String(s.desc || '').trim(),
      items: (s.items || []).filter(isValidMenuItem),
    }))
    .filter((s) => s.items.length > 0);

  // Curated fishery menu: keep section titles/order exactly as authored.
  // organizeMenuSections remaps "Beer Battered Onion Rings" into Drinks via
  // a beverage-name false positive on "beer".
  if (fisheryLocked) {
    const categories = rawSections.map((s) => ({
      category: s.category,
      desc: s.desc,
      items: (s.items || []).map((item) => ({
        ...item,
        category: s.category,
      })),
      image: '',
    }));
    _organizedMenu = {
      confidence: { level: 'high', beverageLed: false },
      size: categories.reduce((n, s) => n + s.items.length, 0) >= 24 ? 'large' : 'medium',
      itemCount: categories.reduce((n, s) => n + s.items.length, 0),
      categoryCount: categories.length,
      categories,
      allItems: categories.flatMap((s) => s.items),
      categoryImages: {},
    };
    return _organizedMenu;
  }

  _organizedMenu = organizeMenuSections(rawSections, {
    subtype: siteConfig.subtype,
    categoryOrder: siteConfig.menuCategoryOrder || null,
  });
  // Hard stop duplicate rows that can make the menu page feel like it loops.
  const seen = new Set();
  _organizedMenu = {
    ..._organizedMenu,
    categories: _organizedMenu.categories.map((section) => {
      const items = [];
      for (const item of section.items || []) {
        const key = `${String(item.name || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '')}|${item.price || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(item);
      }
      return { ...section, items };
    }).filter((s) => s.items.length > 0),
  };
  _organizedMenu.allItems = _organizedMenu.categories.flatMap((s) => s.items);
  _organizedMenu.itemCount = _organizedMenu.allItems.length;
  _organizedMenu.categoryCount = _organizedMenu.categories.length;
  return _organizedMenu;
}

function validMenuSections() {
  return getOrganizedMenu()
    .categories.map((s) => ({
      category: s.category,
      items: s.items.filter(isValidMenuItem),
    }))
    .filter((s) => s.items.length > 0);
}

function slugifyName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function isImageUrl(url) {
  if (!url) return false;
  const lower = String(url).toLowerCase();
  if (
    lower.includes('/collections/') &&
    !/\.(jpg|jpeg|png|webp|gif)(\?|$|#)/i.test(lower)
  )
    return false;
  if (
    lower.includes('/products/') &&
    !/\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(lower)
  )
    return false;
  if (/cdn\/shop\/(files|products)/i.test(lower)) return true;
  if (/\.(jpg|jpeg|png|webp|gif)(\?|$|#)/i.test(lower)) return true;
  if (/(?:images?|img|photos?|uploads|files|media)\//i.test(lower)) return true;
  return false;
}

function normalizeShopifyImageUrl(url) {
  if (!url || !isImageUrl(url)) return '';
  let u = String(url)
    .trim()
    .replace(/&quot;/g, '')
    .replace(/"/g, '')
    .replace(/'/g, '');
  if (u.startsWith('//')) u = `https:${u}`;
  if (/cdn\/shop\//i.test(u)) {
    // Drop Shopify's size suffix so the origin serves the full-resolution file.
    u = u.replace(
      /_(?:\d{2,4}x\d{0,4}|compact|small|medium|large|grande|thumb|icon)(?=\.[a-z]{3,4}(?:\?|$))/gi,
      '',
    );
  }
  return secureAssetUrl(u);
}

// imgproxy-style CDNs (Toast, among others) sign the entire processing path.
// Rewriting the resize option invalidates the signature and the image 403s.
function hasSignedImagePath(url) {
  return /\/[A-Za-z0-9_-]{20,}\/(?:resize|rs|fit|crop|extract):/i.test(
    String(url || ''),
  );
}

function upgradeImageQuality(url) {
  let u = normalizeShopifyImageUrl(url);
  if (!u) return '';
  if (hasSignedImagePath(u)) return u;
  // Ordering platforms serve thumbnails by default; request a display-grade
  // render so hero/about art isn't upscaled from a 720px source.
  u = u.replace(/([?&]size=)(?:small|medium|thumb(?:nail)?)\b/i, '$1large');
  u = u.replace(/([?&]w(?:idth)?=)(\d+)/i, (m, key, w) =>
    Number(w) < 1200 ? `${key}1600` : m,
  );
  // Checkle / similar CDNs bake the size into the filename, often without an
  // extension: photo_550x550 or photo_720x720.jpg
  u = u.replace(/_(\d{2,4})x(\d{2,4})(?=(?:\.[a-z]{3,4})?(?:\?|$))/i, (m, w) =>
    Number(w) < 1000 ? '_1200x1200' : m,
  );
  if (/\/products\//i.test(u) && !/_(\d+)x/.test(u)) return u;
  if (/_(\d+)x/.test(u)) return u;
  return u;
}

function imageMatchesItem(url, item) {
  if (!url || !item?.name) return false;
  const slug = slugifyName(item.name);
  const compact = slug.replace(/-/g, '');
  const lower = url.toLowerCase();
  const tokens = slug.split('-').filter((t) => t.length > 3);
  if (isLogoUrl(url)) return false;
  if (isOriginBannerUrl(url) || /website_banner/i.test(url)) {
    return (
      compact.length > 4 &&
      (lower.includes(compact) || tokens.every((t) => lower.includes(t)))
    );
  }
  if (/\/products\//i.test(lower)) {
    if (tokens.length === 0) return false;
    return tokens.some((t) => lower.includes(t));
  }
  if (tokens.length === 0) return false;
  const hits = tokens.filter((t) => lower.includes(t)).length;
  return hits >= Math.max(1, Math.ceil(tokens.length * 0.6));
}

function findMenuItemImage(item) {
  const direct = upgradeImageQuality(item.image);
  if (direct && imageMatchesItem(direct, item)) return direct;

  const slug = slugifyName(item.name);
  const tokens = slug.split('-').filter((part) => part.length > 2);
  const candidates = allSourceImages.map(upgradeImageQuality).filter(Boolean);

  const productMatch = candidates.find(
    (u) => /cdn\/shop\/products/i.test(u) && imageMatchesItem(u, item),
  );
  if (productMatch) return productMatch;

  const nameMatch = candidates.find((u) => {
    const lower = u.toLowerCase();
    if (!imageMatchesItem(u, item)) return false;
    if (lower.includes(slug.replace(/-/g, ''))) return true;
    return tokens.some((part) => part.length > 3 && lower.includes(part));
  });
  if (nameMatch) return nameMatch;
  return '';
}

const MENU_BOARD_CATEGORY_INDEX = {
  breakfast: 0,
  taco: 0,
  tacos: 0,
  burrito: 1,
  burritos: 1,
  quesadilla: 2,
  quesadillas: 2,
  tostada: 3,
  tostadas: 3,
  torta: 3,
  tortas: 3,
  gordita: 4,
  gorditas: 4,
  flauta: 4,
  flautas: 4,
  alambre: 5,
  alambres: 5,
  plate: 5,
  plates: 5,
  combo: 5,
  combos: 5,
  side: 6,
  sides: 6,
  drink: 7,
  drinks: 7,
  beverage: 7,
  beverages: 7,
  dessert: 7,
  desserts: 7,
};

function boardIndexForItem(item) {
  const catSlug = slugifyName(item.category || '').replace(/-/g, '');
  const name = String(item.name || '').toLowerCase();
  for (const [key, idx] of Object.entries(MENU_BOARD_CATEGORY_INDEX)) {
    if (catSlug.includes(key)) return idx;
  }
  if (/taco/i.test(name)) return 0;
  if (/burrito/i.test(name)) return 1;
  if (/quesadilla/i.test(name)) return 2;
  if (/tostada|torta/i.test(name)) return 3;
  if (/gordita|flauta|dorado/i.test(name)) return 4;
  if (/alambre|plate|combo/i.test(name)) return 5;
  if (/rice|beans|side/i.test(name)) return 6;
  if (/agua|horchata|soda|drink/i.test(name)) return 7;
  return null;
}

function pickMenuBoardForItem(item) {
  const boards = menuBoardImages();
  if (!boards.length) return '';
  const mapped = boardIndexForItem(item);
  if (mapped !== null) return boards[Math.min(mapped, boards.length - 1)];
  const key = `${item.category || ''}|${item.name || ''}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash + key.charCodeAt(i) * (i + 1)) % boards.length;
  }
  return boards[hash];
}

function resolveMenuItemImage(item) {
  if (imagePlan) return imagePlan.getMenuItemImage(item);
  const matched = findMenuItemImage(item);
  if (matched) return secureAssetUrl(matched);
  return '';
}

function resolveMenuCategoryImage(category) {
  if (imagePlan?.getMenuCategoryImage)
    return imagePlan.getMenuCategoryImage(category);
  const org = getOrganizedMenu();
  const section = (org.categories || []).find((c) => c.category === category);
  return section?.image ? secureAssetUrl(section.image) : '';
}

/**
 * The photographed menu board covering this section, if the source identifies
 * one. Labelled as a printed-menu reference at the point of use so it is never
 * passed off as a photo of the food.
 */
function resolveMenuCategoryBoard(category) {
  return imagePlan?.getBoardForCategory?.(category) || '';
}

function menuItemImageProvenance(item) {
  return imagePlan?.getMenuItemProvenance?.(item) || '';
}

function variantItemKey(item) {
  return `${item.category || ''}|${item.name || ''}`;
}

function hasSourceDescription(item) {
  const fromItem = sanitizeCopy(item.desc || '');
  if (
    fromItem &&
    !/signature offering from our/i.test(fromItem) &&
    !isDescriptionAsName(fromItem)
  ) {
    return true;
  }
  const map = brandIntel.menu_descriptions || {};
  if (map[item.name]) return true;
  return Boolean(
    Object.keys(map).find(
      (k) => k.toLowerCase() === (item.name || '').toLowerCase(),
    ),
  );
}

let _variantMenuInfo = null;

// Detects categories whose items are just different styles/proteins of one base
// dish, and produces a single shared "main" description plus short per-item
// "side" descriptions — so cards don't all repeat the same opening.
function getVariantMenuInfo() {
  if (_variantMenuInfo) return _variantMenuInfo;
  const mainByCategory = {};
  const sideByKey = {};
  const useSide = new Set();
  const org = getOrganizedMenu();
  for (const { category, items } of org.categories) {
    if (!items || items.length < 2) continue;
    const parts = items
      .map((it) => ({
        it,
        key: variantItemKey(it),
        parts: menuVariantParts(it),
      }))
      .filter((x) => x.parts && x.parts.detail);
    // These are inherently single-base-dish categories, so any category with
    // 2+ recognizable variants gets one shared lead plus short side lines.
    if (parts.length < 2) continue;
    mainByCategory[category] = parts[0].parts.lead;
    for (const p of parts) {
      sideByKey[p.key] = capitalizeFirst(p.parts.detail).replace(/\.?$/, '.');
      if (!hasSourceDescription(p.it)) useSide.add(p.key);
    }
  }
  _variantMenuInfo = { mainByCategory, sideByKey, useSide };
  return _variantMenuInfo;
}

function categoryLeadDescription(category) {
  const section = (getOrganizedMenu().categories || []).find(
    (s) => s.category === category,
  );
  if (section && section.desc) return sanitizeCopy(section.desc);
  return getVariantMenuInfo().mainByCategory[category] || '';
}

// Card/list text: short "side" description for variant items, else full copy.
function itemListDescription(item) {
  const info = getVariantMenuInfo();
  const key = variantItemKey(item);
  if (info.useSide.has(key)) return info.sideByKey[key];
  return itemDescription(item);
}

function itemDescription(item) {
  const fromItem = sanitizeCopy(item.desc || '');
  if (
    fromItem &&
    !/signature offering from our/i.test(fromItem) &&
    !isDescriptionAsName(fromItem)
  ) {
    return fromItem;
  }
  const map = brandIntel.menu_descriptions || {};
  if (map[item.name]) return sanitizeCopy(map[item.name]);
  const key = Object.keys(map).find(
    (k) => k.toLowerCase() === (item.name || '').toLowerCase(),
  );
  if (key) return sanitizeCopy(map[key]);

  let desc =
    describeMenuItem(item, siteConfig.subtype) || inferMenuDescription(item);
  const dupKey = desc.toLowerCase();
  const seen = _usedDescriptions.get(dupKey) || 0;
  if (seen > 0) {
    const protein = extractProteinFromName(item.name);
    const suffix = protein
      ? ` (${item.name.split('(')[0].trim()})`
      : ` — ${item.name}`;
    desc = `${desc.replace(/\.$/, '')}${suffix}.`;
  }
  _usedDescriptions.set(dupKey, seen + 1);
  return desc;
}

function flavorNote(seed) {
  const notes = [
    'bright citrus and honey',
    'stone fruit and milk chocolate',
    'caramel sweetness and gentle acidity',
    'floral aromatics with a tea-like finish',
    'ripe berry and cocoa nib',
    'brown sugar and warm spice',
  ];
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h + seed.charCodeAt(i)) % 997;
  return notes[h % notes.length];
}

function inferMenuDescription(item) {
  const name = item.name || 'this item';
  const lower = name.toLowerCase();
  const cat = (item.category || 'menu').toLowerCase();
  const subtype = siteConfig.subtype;

  if (/gift|card/i.test(lower)) {
    return `Digital credit redeemable online or in-store — an easy way to share a great meal or drink. Recipients choose what they love from our full offering.`;
  }
  if (/subscription/i.test(lower)) {
    return `Recurring deliveries of freshly roasted coffee, rotated to highlight seasonal lots at peak flavor. Each shipment arrives ready to brew with pronounced aromatics and a clean cup.`;
  }
  if (
    /aeropress|kalita|chemex|dripper|brewer|grinder|bambino|barista|breville|boiler|kettle|scale/i.test(
      lower,
    )
  ) {
    return `Professional-grade brew equipment chosen by our team for consistency and durability. Delivers repeatable extractions so every cup reflects the coffee as intended.`;
  }
  if (
    /hoodie|tee|shirt|crew|apparel|logo|merch|longsleeve|beanie|socks/i.test(
      lower,
    )
  ) {
    return `Soft, everyday apparel printed with our mark — made for regulars who want to rep the brand off-site. Comfortable fit with a clean, minimal look.`;
  }
  if (/cascara|cherry/i.test(lower)) {
    return `Dried coffee cherry husks steeped like tea — a fragrant, low-caffeine alternative with dried fruit and hibiscus notes.`;
  }
  if (/decaf|placebo|half caff|fraction/i.test(lower)) {
    return `Carefully decaffeinated to retain sweetness and body without the buzz. Smooth and balanced — ideal for late-day pours.`;
  }
  if (/day dream|weekend|bolt|eureka|blend/i.test(lower)) {
    return `House-crafted blend roasted for balance across brew methods. Expect ${flavorNote(name)} in a round, approachable cup.`;
  }

  const isMexicanVenue =
    subtype === 'mexican' ||
    /taqueria|taco|tacos|mexican|cantina|burrito|caporal/i.test(
      `${businessName} ${displayUsp}`,
    );
  if (isMexicanVenue) {
    if (/burrito/i.test(lower)) {
      return `A flour tortilla wrapped around seasoned fillings, rice, beans, and cheese — grilled until the edges turn golden and the center stays hearty.`;
    }
    if (/quesadilla/i.test(lower)) {
      return `Melted cheese and your choice of filling pressed inside a griddled tortilla until crisp outside and gooey within.`;
    }
    if (/nacho/i.test(lower)) {
      return `Crisp tortilla chips layered with melted cheese, toppings, and house salsa — built to share and finished while hot.`;
    }
    if (/salsa|guac|guacamole/i.test(lower)) {
      return `Made fresh in small batches with ripe produce and balanced seasoning — bright, aromatic, and the kind of condiment you finish to the last scoop.`;
    }
    if (/taco/i.test(lower)) {
      return `Handmade and filled to order with seasoned proteins, fresh toppings, and house salsas — the kind of taco worth coming back for.`;
    }
    if (/rice|beans|refried/i.test(lower)) {
      return `Simmered low and slow with aromatics until rich and comforting — the classic side that anchors every plate.`;
    }
    return `Prepared fresh on our line with seasoned proteins, house salsas, and the kind of bold flavor you'd expect from a neighborhood taqueria.`;
  }

  const isCoffeeVenue =
    subtype === 'coffee' ||
    /coffee|roast|espresso|cafe|café/i.test(`${businessName} ${displayUsp}`);
  if (
    isCoffeeVenue &&
    !/breville|kalita|aeropress|tee|hoodie|taco|burrito/i.test(lower)
  ) {
    const producer = name.replace(/\d+/g, '').trim();
    return `Single-origin lot sourced with traceability and roasted to express terroir. In the cup: ${flavorNote(producer || name)} with a clean, refined finish.`;
  }

  if (/taco|burrito|quesadilla|salsa|guac|enchilada/i.test(lower + cat)) {
    return `Built to order with seasoned fillings and house salsas — bold, fresh, and balanced heat.`;
  }
  if (/burger|steak|rib|brisket|smoke/i.test(lower + cat)) {
    return `Slow-crafted with attention to seasoning and smoke — rich, savory, and deeply satisfying.`;
  }
  if (/salad|bowl|vegan|vegetable/i.test(lower + cat)) {
    return `Composed with seasonal produce and bright dressings — light, fresh, and full of texture.`;
  }

  return `Made fresh for our ${cat} with ingredients we stand behind. Thoughtfully prepared and full of flavor from first bite to last.`;
}

function itemHasImage(item) {
  if (imagePlan) return imagePlan.itemHasRealImage(item);
  return Boolean(findMenuItemImage(item));
}

function flattenMenuItems() {
  return getOrganizedMenu().allItems.filter(isValidMenuItem);
}

function menuItemId(item) {
  return slugifyName(item.name) || 'item';
}

function detectSiteProfile() {
  const items = flattenMenuItems();
  const boards = menuBoardImages();
  const storyParagraphs = (aboutStory.paragraphs || []).filter(
    (p) => !isJunkCopy(p) && !isAggregatorCopy(p),
  );
  const categories = [...new Set(items.map((i) => i.category).filter(Boolean))];
  const featureable = pickFeatured(items, 12);
  const featureableCategories = [
    ...new Set(featureable.map((i) => i.category).filter(Boolean)),
  ];
  const realServices = serviceSplit().services;
  const menuConfidence = getOrganizedMenu().confidence || { level: 'none' };
  // A scrape of nothing but add-on rows cannot drive a menu-forward homepage.
  const menuIsTrustworthy =
    menuConfidence.level === 'high' || menuConfidence.level === 'medium';

  // Only exact dish assignments count toward card-photo coverage. Category art
  // can still drive section layouts, but must not make every dish appear
  // photo-backed.
  const imagedItems = items.filter(itemHasImage);
  const menuImageCount = imagedItems.length;
  const categoryImageCount = (getOrganizedMenu().categories || []).filter(
    (category) => resolveMenuCategoryImage(category.category),
  ).length;
  const menuImageCoverage = items.length ? menuImageCount / items.length : 0;
  const hasModifiers = items.some((i) => (i.modifiers || []).length > 0);

  const storyBlob = [
    aboutStory.lead,
    ...(aboutStory.paragraphs || []),
    usp,
    ...(entities.services || []),
  ]
    .map((s) => String(s || ''))
    .join(' ');

  const cateringService = realServices.some((s) => /cater/i.test(s.title || s));
  const cateringCopy =
    /cater(?:ing)?|private (?:dining|events?)|party (?:tray|pack|order)|corporate lunch|quincea[nñ]era|wedding catering/i.test(
      storyBlob,
    );
  const richCateringCopy =
    /(?:corporate|quincea[nñ]era|wedding|block part(?:y|ies)|private (?:dining|event)|catering (?:menu|package|tray|order))/i.test(
      storyBlob,
    );
  const cateringItems = items.filter((i) =>
    /cater|party tray|party pack|platter|family (?:pack|meal)|bulk order|event catering/i.test(
      `${i.name || ''} ${i.category || ''} ${i.desc || ''}`,
    ),
  );
  // page = rich evidence; section = credible signal only; none = omit entirely
  let cateringTier = 'none';
  if (
    cateringItems.length >= 2 ||
    (cateringCopy && richCateringCopy) ||
    (cateringCopy && cateringService && cateringItems.length >= 1)
  ) {
    cateringTier = 'page';
  } else if (cateringService || cateringCopy) {
    cateringTier = 'section';
  }

  const hasGallery =
    (entities.images || []).filter(
      (u) => u && !isLogoUrl(u) && !isMenuBoardImage(u),
    ).length >= 4;
  const hasReviews =
    /review|google rating|yelp|★★/i.test(storyBlob) ||
    extractedTrustStats.some((t) =>
      /review|rating|★/i.test(`${t.label}${t.value}`),
    );
  const hasOrderOnline =
    /order online|order now|delivery|takeout|take-out/i.test(storyBlob);
  const hasReservations = /reserv(?:e|ation)|book a table/i.test(storyBlob);
  const hasRetail = items.some((i) =>
    /merch|merchand|gift card|retail|bean|apparel/i.test(
      `${i.category || ''} ${i.name || ''}`,
    ),
  );
  const hasAlcohol = items.some((i) =>
    /beer|wine|cocktail|margarita|ipa|lager|cerveza/i.test(
      `${i.name || ''} ${i.category || ''}`,
    ),
  );
  const drinkItems = items.filter((i) =>
    /drink|beverage|beer|wine|cocktail|soda|coffee|tea|shake|margarita|well|draft|pint/i.test(
      `${i.category || ''} ${i.name || ''}`,
    ),
  );
  const foodItems = items.filter((i) => !drinkItems.includes(i));
  const hasDrinkMenu =
    drinkItems.length >= 4 &&
    (siteConfig.subtype === 'pub' ||
      siteConfig.subtype === 'brewery' ||
      hasAlcohol ||
      drinkItems.length >= 6);

  return {
    menuItemCount: items.length,
    menuBoardCount: boards.length,
    menuConfidence: menuConfidence.level,
    menuDishRatio: menuConfidence.dishRatio,
    hasStructuredMenu: items.length >= 4 && menuIsTrustworthy,
    hasMenuBoards: boards.length > 0,
    // Real photos left after hero/about/contact/menu slots are filled. Counted
    // without claiming so planning can ask before rendering commits.
    galleryPhotoCount: imagePlan?.countGalleryCandidates?.() || 0,
    hasProductPhotos: menuImageCount >= 2,
    menuImageCount,
    categoryImageCount,
    menuImageCoverage: Number(menuImageCoverage.toFixed(2)),
    categoryCount: categories.length,
    hasModifiers,
    hasAboutStory:
      storyParagraphs.length > 0 ||
      Boolean(
        aboutStory.lead &&
        !isJunkCopy(aboutStory.lead) &&
        !isDomainCopy(aboutStory.lead),
      ),
    hasTrustStats: extractedTrustStats.length > 0,
    locationCount: venueLocations().length,
    hasContact: !!(resolvedContact.phone || resolvedContact.address),
    hasHours: !!resolvedContact.hours,
    categories,
    featureableCategoryCount: featureableCategories.length,
    serviceCount: realServices.length,
    cateringTier,
    cateringItemCount: cateringItems.length,
    hasCatering: cateringTier !== 'none',
    hasGallery,
    hasReviews,
    hasOrderOnline,
    hasReservations,
    hasRetail,
    hasAlcohol,
    hasDrinkMenu,
    drinkItemCount: drinkItems.length,
    foodItemCount: foodItems.length,
    beverageLed: Boolean(menuConfidence.beverageLed),
    breakfastLed: /\b(breakfast|omelette|omelet|pancake|toast|hash brown)\b/.test(
      items.map((i) => `${i.name || ''} ${i.category || ''}`).join(' ').toLowerCase(),
    ),
  };
}

function menuItemDataAttrs(item, imageOverride) {
  const image =
    imageOverride !== undefined ? imageOverride : resolveMenuItemImage(item);
  const provenance = image ? menuItemImageProvenance(item) : '';
  const desc = itemDescription(item);
  const displayPrice = item.market_price
    ? 'Market'
    : formatPrice(item.price);
  // Same parser as the displayed price, so the cart can never charge a number
  // the page does not show.
  const price = item.market_price ? '' : cartPriceValue(item.price);
  const modifiers = item.modifiers || [];
  const defaultProtein = inferDefaultProteinChoice(item);
  const modAttr = modifiers.length
    ? ` data-item-modifiers="${esc(JSON.stringify(modifiers))}"`
    : '';
  const proteinAttr = defaultProtein
    ? ` data-item-default-protein="${esc(defaultProtein)}"`
    : '';
  const imageAttr = image ? ` data-item-image="${esc(image)}"` : '';
  const provenanceAttr = image
    ? ` data-item-image-provenance="${esc(provenance)}"`
    : '';
  return `
    data-item-id="${esc(menuItemId(item))}"
    data-item-name="${esc(item.name)}"
    data-item-price="${price}"
    data-item-price-display="${esc(displayPrice)}"
    data-item-desc="${esc(desc)}"
    ${imageAttr}
    ${provenanceAttr}
    data-item-category="${esc(item.category || '')}"
    data-item-modifier-source="${esc(item.modifier_source || '')}"${modAttr}${proteinAttr}`;
}

function buildSideMenuItem(item) {
  const price = formatPrice(item.price);
  const desc = itemListDescription(item);
  const image = resolveMenuItemImage(item);
  const provenance = menuItemImageProvenance(item);
  const thumb = image
    ? `<div class="side-menu-thumb${provenance === 'illustrative' ? ' side-menu-thumb--illustrative' : ''}" data-optional-visual>
        <img src="${esc(image)}" alt="${esc(item.name)}" loading="lazy" decoding="async"${IMG_FALLBACK}>
      </div>`
    : '';
  return `
    <article class="side-menu-item side-menu-item-trigger menu-item-trigger${image ? ' side-menu-item--media' : ''}" tabindex="0" role="button"${menuItemDataAttrs(item, image)}>
      ${thumb}
      <div class="side-menu-body">
        <div class="side-menu-head">
          <h4>${esc(item.name)}</h4>
          ${price ? `<span class="side-menu-price">${esc(price)}</span>` : ''}
        </div>
        <p class="side-menu-desc">${esc(desc)}</p>
        ${
          price
            ? ui.button({
                label: 'Add to Cart',
                variant: 'quiet',
                size: 'sm',
                extraClass: 'side-menu-add',
                'data-action': 'add-cart',
              })
            : ''
        }
      </div>
    </article>`;
}

function buildMenuCard(item, opts = {}) {
  const image = resolveMenuItemImage(item);
  const desc = opts.teaser !== undefined ? opts.teaser : itemDescription(item);
  const priced = formatPrice(item.price);
  const add = priced
    ? ui.button({
        label: 'Add',
        variant: 'solid',
        size: 'sm',
        'data-action': 'add-cart',
      })
    : '';
  const footer = `${ui.price({ value: priced })}${add}<span class="menu-card-hint">View details</span>`;
  return ui.mediaCard({
    image,
    alt: item.name,
    title: item.name,
    meta: item.category || '',
    body: desc ? (desc.length > 90 ? `${desc.slice(0, 87)}…` : desc) : '',
    footer,
    extraClass: `menu-card menu-item-trigger${image ? '' : ' menu-card--no-media'}`,
    rawAttrs: menuItemDataAttrs(item, image),
    role: 'button',
    tabindex: '0',
    ratio: '4/3',
  });
}

// ── Content Builders ───────────────────────────────────────

function cssUrl(url) {
  return String(url || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function heroBackgroundStyle() {
  const img = heroBackgroundImage();
  if (img) {
    return `background-image: linear-gradient(105deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.25) 100%), url('${cssUrl(img)}'); background-size: cover; background-position: center;`;
  }
  return `background: linear-gradient(135deg, ${palette.primary} 0%, ${palette.bg} 55%, ${palette.surface} 100%);`;
}

function finalizeSiteDesign() {
  const brandDesign = brandData.design || entities.design || {};
  const siteProfile = detectSiteProfile();
  const resolved = resolveSiteDesign({
    subtype: siteConfig.subtype,
    profile: siteConfig.profile || {},
    siteProfile,
    businessName,
    brandDesign,
  });
  Object.assign(siteConfig, resolved);
  if (!siteConfig.pagePlan) siteConfig.pagePlan = planPages(siteProfile);
  siteConfig.siteProfile = siteProfile;

  // Interim Fishery deployment: phone-forward single landing page while the
  // full catalog is finalized. No menu/about/contact pages or cart chrome.
  if (fisheryLocked) {
    const phoneLabel = `Call ${fisheryPhoneDisplay()}`;
    siteConfig.landingMode = 'phone-only';
    siteConfig.pagePlan = [{ id: 'index', title: 'Home', file: 'index.html' }];
    siteConfig.homeSections = ['hero', 'location'];
    siteConfig.homeSectionPlan = [
      { id: 'hero', variant: 'default' },
      { id: 'location', variant: 'default' },
    ];
    siteConfig.compositionRecipe = 'phone-landing';
    siteConfig.hero = {
      ...siteConfig.hero,
      eyebrow: 'Call Ahead',
      primary_cta: phoneLabel,
      secondary_cta: phoneLabel,
      subheadline: FISHERY_STATIC_USP,
    };
  }

  if (_organizedMenu && resolved.menuCategoryOrder && !fisheryLocked) {
    const byCategory = groupByCategory(_organizedMenu.allItems);
    const sorted = sortCategoryEntries(
      byCategory,
      siteConfig.subtype,
      resolved.menuCategoryOrder,
      {
        beverageLed: Boolean(_organizedMenu.confidence?.beverageLed),
      },
    );
    _organizedMenu.categories = sorted.map(([category, items]) => ({
      category,
      items,
      image:
        (_organizedMenu.categories || []).find((c) => c.category === category)
          ?.image || '',
    }));
  }
  // Reset plan so it picks up any category reordering, then fill copy slots.
  contentPlan = null;
  refreshDisplayUsp();
  console.log('[DEBUG] Resolved layout:', {
    layout: siteConfig.layout,
    layout_variant: siteConfig.layoutVariant,
    hero_style: siteConfig.heroStyle,
    menu_mode: siteConfig.menuMode,
    nav_style: siteConfig.navStyle,
    interaction: siteConfig.interactionStyle,
    composition: siteConfig.compositionRecipe,
    home_sections: siteConfig.homeSections,
    pages: (siteConfig.pagePlan || []).map((p) => p.id),
    catering: siteProfile.cateringTier,
    eyebrow: siteConfig.hero?.eyebrow,
    fonts: siteConfig.fonts?.heading,
  });
}

function buildHero() {
  switch (siteConfig.heroStyle) {
    case 'taqueria':
      return buildHeroTaqueria();
    case 'split':
      return buildHeroSplit();
    case 'editorial':
      return buildHeroEditorial();
    case 'minimal':
      return buildHeroMinimal();
    case 'gallery':
      return buildHeroGallery();
    case 'cinematic':
    default:
      return buildHeroCinematic();
  }
}

function buildHeroActions({ menuFirst = true, menuLabel, contactLabel } = {}) {
  if (fisheryLocked) {
    const phone = fisheryPhoneDisplay();
    return `<div class="hero-actions hero-actions--phone">
    ${ui.button({
      label: `Call ${phone}`,
      href: fisheryPhoneHref(),
      variant: 'solid',
      size: 'lg',
      iconName: 'phone',
      extraClass: 'btn btn-phone-cta',
    })}
  </div>`;
  }
  const menu = ui.button({
    label: menuLabel || siteConfig.hero.secondary_cta || 'View Menu',
    href: 'menu.html',
    variant: 'solid',
    size: 'lg',
    iconName: 'arrow',
    extraClass: 'btn',
  });
  const contact = ui.button({
    label: contactLabel || siteConfig.hero.primary_cta || 'Contact Us',
    href: 'contact.html',
    variant: 'outline',
    size: 'lg',
    iconName: 'arrow',
    extraClass: 'btn',
  });
  return `<div class="hero-actions">${menuFirst ? menu + contact : contact + menu}</div>`;
}

function buildHeroCopy({ ledeClass = '' } = {}) {
  const heroEyebrow =
    (siteConfig.homeSections || []).includes('featured') ||
    (siteConfig.homeSections || []).includes('featured-scroll')
      ? ''
      : siteConfig.hero.eyebrow;
  return `${heroEyebrow ? ui.kicker({ label: heroEyebrow, extraClass: 'eyebrow' }) : ''}
    <h1>${esc(businessName)}</h1>
    <p class="lede${ledeClass ? ` ${ledeClass}` : ''}">${esc(displayUsp)}</p>`;
}

function buildHeroCinematic() {
  const stats = extractedTrustStats;
  const statInline = stats.length
    ? `<div class="hero-stat-inline"><span class="hero-stat-val">${esc(stats[0].value)}</span> ${esc(stats[0].label)}</div>`
    : '';

  return `
<section class="hero hero--cinematic${heroBackgroundImage() ? ' hero--on-image' : ''}">
  <div class="hero-cinematic-bg" style="${heroBackgroundStyle()}"></div>
  <div class="container hero-cinematic-inner">
    ${buildHeroCopy()}
    ${statInline}
    ${buildHeroActions({ menuFirst: false })}
  </div>
</section>`;
}

function buildHeroSplit() {
  const img = secureAssetUrl(
    pickHeroVisualImage() || pickHeroImage() || storefrontImage(),
  );
  const flip = siteConfig.layoutVariant === 'b' ? ' hero-split-grid--flip' : '';
  const copyOnly = img ? '' : ' hero-split-grid--copy-only';
  const trim = heroTrimHtml('split-trim');
  return `
<section class="hero hero--split${trim.className}">
  ${trim.html}
  <div class="container hero-split-grid${flip}${copyOnly}">
    <div class="hero-split-copy">
      ${buildHeroCopy()}
      ${buildHeroActions()}
    </div>
    ${img ? `<div class="hero-split-visual" data-optional-visual><img src="${esc(img)}" alt="${esc(heroAltText())}" loading="eager" decoding="async"${IMG_FALLBACK}></div>` : ''}
  </div>
</section>`;
}

function buildHeroEditorial() {
  const trim = heroTrimHtml('editorial-trim');
  return `
<section class="hero hero--editorial${trim.className}">
  ${trim.html}
  <div class="container hero-editorial-inner">
    ${buildHeroCopy({ ledeClass: 'hero-editorial-lede' })}
    ${buildHeroActions()}
  </div>
</section>`;
}

function buildHeroMinimal() {
  return `
<section class="hero hero--minimal">
  <div class="container hero-minimal-inner">
    ${buildHeroCopy()}
    ${buildHeroActions()}
  </div>
</section>`;
}

function buildHeroGallery() {
  const boards = menuBoardImages().slice(0, 6);
  const tiles = boards
    .map(
      (url, i) =>
        `<div class="hero-gallery-tile${i === 0 ? ' hero-gallery-tile--lead' : ''}"><img src="${esc(url)}" alt="" loading="${i === 0 ? 'eager' : 'lazy'}"></div>`,
    )
    .join('');
  return `
<section class="hero hero--gallery${boards.length ? ' hero--on-image' : ' hero--gallery-plain'}">
  ${boards.length ? `<div class="hero-gallery-mosaic">${tiles}</div>` : ''}
  <div class="container hero-gallery-copy">
    ${buildHeroCopy()}
    ${buildHeroActions({ menuLabel: 'View Menu' })}
  </div>
</section>`;
}

function venueSeed(salt = '') {
  return hashSeed(`${businessName}::${salt}`);
}

// The decorative trim is chosen per venue so the same accent bar doesn't
// appear on every site sharing a layout.
const HERO_TRIMS = ['none', 'bar', 'hairline', 'inset'];

function heroTrimHtml(salt = 'hero-trim') {
  const trim = HERO_TRIMS[venueSeed(salt) % HERO_TRIMS.length];
  if (trim === 'none') return { className: ' hero--trim-none', html: '' };
  return {
    className: ` hero--trim-${trim}`,
    html: `<div class="hero-trim hero-trim--${trim}" aria-hidden="true"></div>`,
  };
}

/**
 * A photo of the building beats no photo at all when the venue has no
 * usable dish photography.
 */
function storefrontImage() {
  const ranked = scoredImages(allSourceImages).filter(
    (x) =>
      !isLogoUrl(x.url) &&
      !isMenuBoardImage(x.url) &&
      !isNonEditorialAsset(x.url),
  );
  const venue = ranked.find((x) => isVenueImageUrl(x.url));
  return venue ? venue.url : '';
}

function heroAltText() {
  const plan = ensureContentPlan();
  const dish = (plan.facts?.dishLabels || [])[0];
  if (dish) return `${businessName} — ${dish}`;
  const city = plan.facts?.city;
  return city ? `${businessName} in ${city}` : businessName;
}

// A broken CDN link must collapse the frame, not render a bordered alt box.
const IMG_FALLBACK =
  ' onerror="this.closest(\'[data-optional-visual]\')?.remove()"';

function buildHeroTaqueria() {
  let heroImg = secureAssetUrl(
    heroVisualImage() || pickHeroImage() || storefrontImage(),
  );
  if (heroImg && isMenuBoardImage(heroImg))
    heroImg = secureAssetUrl(storefrontImage());
  const trim = heroTrimHtml();
  // Alternate which side the art sits on so venues sharing this layout differ.
  const flip =
    heroImg && venueSeed('hero-side') % 2 === 1
      ? ' hero-taqueria-grid--flip'
      : '';
  const copyOnly = heroImg ? '' : ' hero-taqueria-grid--copy-only';
  return `
<section class="hero hero--taqueria${trim.className}">
  ${trim.html}
  <div class="container hero-taqueria-grid${flip}${copyOnly}">
    <div class="hero-taqueria-copy">
      ${buildHeroCopy()}
      ${buildHeroActions()}
    </div>
    ${
      heroImg
        ? `<div class="hero-taqueria-visual" data-optional-visual><img src="${esc(heroImg)}" alt="${esc(heroAltText())}"${IMG_FALLBACK}></div>`
        : ''
    }
  </div>
</section>`;
}

function locationAddress(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return sanitizeAddress(sanitizeCopy(entry));
  return sanitizeAddress(sanitizeCopy(entry.address || entry.formatted || ''));
}

function primaryAddress() {
  return (
    sanitizeAddress(sanitizeCopy(resolvedContact.address || '')) ||
    locationAddress((entities.locations || [])[0]) ||
    ''
  );
}

/**
 * Every storefront this venue runs, cleaned and de-duplicated.
 *
 * A single entry means an ordinary one-location venue and callers should keep
 * treating `resolvedContact.address` as the address. Two or more means the site
 * must stop implying there is only one place to visit.
 */
function venueLocations() {
  const raw = Array.isArray(entities.locations) ? entities.locations : [];
  const cleaned = raw.map(locationAddress).filter(Boolean);
  const primary = primaryAddress();
  const ordered = primary ? [primary, ...cleaned] : cleaned;
  const seen = new Set();
  const out = [];
  for (const addr of ordered) {
    // Match on street number + name so the same address written two ways
    // (with and without city/zip) is not counted twice.
    const key = addr
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join(' ');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(addr);
  }
  return out;
}

function hasMultipleLocations() {
  return venueLocations().length > 1;
}

/** City or neighbourhood label for a location, for scannable headings. */
function locationLabel(address, index) {
  const city = parseCityFromAddress(address);
  if (city) return city;
  const street = String(address || '')
    .split(',')[0]
    .trim();
  return street || `Location ${index + 1}`;
}

/**
 * Labels for every location, disambiguated.
 *
 * Two cafes in the same city both came out labelled "Grand Rapids", which tells
 * a reader nothing about which is which — so where a city repeats, the street
 * identifies each one instead.
 */
function locationLabels() {
  const locations = venueLocations();
  const cities = locations.map((addr, i) => locationLabel(addr, i));
  const counts = cities.reduce(
    (acc, c) => acc.set(c, (acc.get(c) || 0) + 1),
    new Map(),
  );
  return locations.map((addr, i) => {
    const city = cities[i];
    if (counts.get(city) === 1) return city;
    const street = String(addr || '')
      .split(',')[0]
      .replace(/^\d+\s+/, '')
      .trim();
    return street ? `${street} · ${city}` : `${city} ${i + 1}`;
  });
}

function venueLocationRecords() {
  const locations = venueLocations();
  const labels = locationLabels();
  const raw = Array.isArray(entities.locations) ? entities.locations : [];
  return locations.map((address, i) => {
    const match = raw.find((entry) => locationAddress(entry) === address);
    const sourceId =
      match && match.id != null && String(match.id)
        ? `ext-${String(match.id)}`
        : `addr-${i}`;
    const name =
      (match && typeof match === 'object' && match.name
        ? sanitizeCopy(match.name)
        : '') || labels[i];
    return { id: sourceId, source_id: sourceId, name, address };
  });
}

/**
 * A section listing all storefronts, shown only for multi-location venues.
 * Without this the site presented one address as the whole business.
 */
function locationCityList() {
  const cities = [];
  venueLocations().forEach((address, i) => {
    const label = locationLabel(address, i);
    if (label && !cities.includes(label)) cities.push(label);
  });
  if (cities.length < 2) return '';
  if (cities.length === 2) return `${cities[0]} and ${cities[1]}`;
  return `${cities.slice(0, -1).join(', ')} and ${cities[cities.length - 1]}`;
}

/**
 * @param {'home'|'contact'} variant Home and contact both need to acknowledge
 *   the extra locations, but identical wording on two pages gets stripped by the
 *   cross-page dedupe pass, so each page states it differently.
 */
function buildLocationsSection({ variant = 'contact' } = {}) {
  const locations = venueLocations();
  if (locations.length < 2) return '';
  const labels = locationLabels();
  const cards = locations
    .map((address, i) => {
      const mapHref = `https://maps.google.com/maps?q=${encodeURIComponent(address)}`;
      return `<article class="location-card">
      <h3>${esc(labels[i])}</h3>
      <p class="location-card-address">${esc(address)}</p>
      <a class="location-card-link" href="${esc(mapHref)}" target="_blank" rel="noopener noreferrer">Get directions</a>
    </article>`;
    })
    .join('\n');
  const cities = locationCityList();
  const heading =
    variant === 'home'
      ? {
          kicker: `${locations.length} Locations`,
          title: cities
            ? `Find us in ${cities}`
            : `${locations.length} places to find us`,
          // Deliberately under the dedupe threshold so the contact page keeps
          // its own fuller note.
          lede: 'Pick whichever is closer.',
        }
      : {
          kicker: 'All Locations',
          title: `Every ${businessName}`,
          lede: `Hours can differ by location, so call ahead if you're making a special trip.`,
        };
  return `
<section class="section venue-locations">
  <div class="container">
    ${ui.sectionHeader({ ...heading, align: sectionHeadAlign('locations') })}
    <div class="location-card-grid">${cards}</div>
  </div>
</section>`;
}

function buildLocationBar() {
  const phone = resolvedContact.phone;
  const address = resolvedContact.address;
  if (!phone && !address) return '';
  const entries = [
    phone
      ? {
          label: 'Call',
          value: phone,
          iconName: 'phone',
          html: `<a href="tel:${esc(phone.replace(/\D/g, ''))}">${esc(phone)}</a>`,
        }
      : null,
    address
      ? {
          // Naming the city makes it obvious this is one of several, rather
          // than presenting a single address as the whole business.
          label: hasMultipleLocations() ? locationLabel(address, 0) : 'Visit',
          value: address,
          iconName: 'pin',
        }
      : null,
    resolvedContact.hours
      ? { label: 'Hours', value: resolvedContact.hours, iconName: 'clock' }
      : null,
    hasMultipleLocations()
      ? {
          label: 'Locations',
          value: `${venueLocations().length} locations`,
          iconName: 'pin',
          html: `<a href="contact.html">View all ${venueLocations().length} locations</a>`,
        }
      : null,
  ].filter(Boolean);
  return `
<section class="location-bar">
  <div class="container location-bar-inner">
    ${ui.infoGrid({ entries })}
  </div>
</section>`;
}

function buildMenuPreviewStrip() {
  const boards = menuBoardImages();
  if (!boards.length) return '';
  // One page only, and only if one is spare. Showing four here meant the home
  // page and the menu page displayed the same photos.
  const url = homeBoardPage();
  if (!url) return '';
  // Labelled by what the photo is known to show. This used to pair board N
  // with category N, so a photo of the drinks list could be captioned "Tacos"
  // purely because tacos came first.
  const label =
    boardCategoryName(url) || `Printed menu · page ${boardPageNumber(url)}`;
  const thumbs = [
    ui.mediaCard({
      image: url,
      alt: `${businessName} printed menu`,
      title: label,
      meta: 'Menu',
      href: 'menu.html',
      ratio: '3/2',
      overlay: true,
    }),
  ];
  const plan = ensureContentPlan();
  return `
<section class="section menu-preview-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Our Menu',
      title: 'Explore the Full Menu',
      lede: plan.menuIntro,
      align: sectionHeadAlign('menu-preview', ['stack', 'split']),
      actions: ui.button({
        label: 'See Full Menu',
        href: 'menu.html',
        variant: 'outline',
        iconName: 'arrow',
      }),
    })}
    ${ui.bentoGrid({
      tiles: thumbs.map((content, i) => ({
        content,
        span: i === 0 && thumbs.length > 2 ? 4 : 2,
        tall: i === 0,
      })),
    })}
  </div>
</section>`;
}

function specialtyCopyForCategory(cat) {
  const c = String(cat || '').toLowerCase();
  if (/taco/i.test(c)) {
    return 'Corn tortillas, cilantro, onion, and your choice of seasoned meats — built to order on the line.';
  }
  if (/burrito/i.test(c)) {
    return 'Flour tortillas loaded with rice, beans, cheese, and your protein of choice.';
  }
  if (/quesadilla/i.test(c)) {
    return 'Melted cheese and fillings pressed inside a griddled tortilla until crisp outside.';
  }
  if (/plate|combo|alambre/i.test(c)) {
    return 'Full plates with sides — the kind of homestyle comfort food you crave.';
  }
  if (/breakfast/i.test(c)) {
    return 'Morning plates from the griddle — savory, filling, and ready early.';
  }
  if (/coffee|espresso|latte/i.test(c)) {
    return 'Cups pulled with care — balanced extraction and a clean finish.';
  }
  if (/pastry|bakery|bread/i.test(c)) {
    return 'Baked fresh for the case — butter, slow fermentation, and daily turnover.';
  }
  if (/pizza|calzone|stromboli/i.test(c) && !/seafood|fishery|fish\b|perch|walleye/i.test(c)) {
    return 'Pies finished to order — crisp edges, generous toppings, ready to share.';
  }
  if (/\bpie\b/i.test(c) && /dessert|sweet|apple|cherry|pumpkin/i.test(c)) {
    return 'Dessert pies finished daily — simple, seasonal, and worth saving room for.';
  }
  if (/bbq|brisket|smoke|rib/i.test(c)) {
    return 'Pit-smoked and sliced when you order — bark, smoke, and house sides.';
  }
  return `${String(cat)} from this kitchen — made the way regulars expect, every time.`;
}

function shortDishLabel(name) {
  let n = String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*[-–—]\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = n.split(' ');
  if (words.length > 4) n = words.slice(0, 4).join(' ');
  return titleCase(n);
}

/**
 * Category cards built from the dishes the venue actually sells, so the copy
 * names real food instead of restating the category label.
 */
const _renderedSpecialtyCategories = new Set();

// Categories the homepage already headlines through the featured rail. The
// specialty cards skip them so the page doesn't sell the same dish twice.
function homeFeaturedCategories() {
  if (
    !siteConfig.homeSections?.some?.((s) => {
      const id = String(s?.id || s);
      return id === 'featured' || id === 'featured-scroll' || id === 'menu';
    })
  ) {
    return new Set();
  }
  return new Set(
    pickFeatured(flattenMenuItems(), 4).map((i) =>
      String(i.category || '').trim(),
    ),
  );
}

function buildTaqueriaSpecialties(profile, opts = {}) {
  const avoidUsed = opts.avoidUsed === true;
  const pool = pickFeatured(flattenMenuItems(), 24);
  const byCategory = new Map();
  for (const item of pool) {
    const cat = String(item.category || '').trim();
    if (!cat) continue;
    if (
      ['side', 'drink', 'dessert', 'retail'].includes(
        categoryRole(cat, siteConfig.subtype),
      )
    )
      continue;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(item);
  }

  let ordered = [...byCategory.entries()].sort(
    (a, b) => b[1].length - a[1].length,
  );
  // The story page shows a different slice than the homepage, and shows nothing
  // rather than repeating it.
  if (avoidUsed) {
    ordered = ordered.filter(([cat]) => !_renderedSpecialtyCategories.has(cat));
    if (ordered.length < 2) return '';
  } else {
    const headlined = homeFeaturedCategories();
    const fresh = ordered.filter(([cat]) => !headlined.has(cat));
    // Drop the section entirely rather than restating the featured rail.
    if (headlined.size && fresh.length < 2) return '';
    if (fresh.length >= 2) ordered = fresh;
  }
  const chosen = ordered.slice(0, 3);

  const items = chosen
    .map(([cat, dishes]) => {
      const labels = [
        ...new Set(dishes.map((d) => shortDishLabel(d.name)).filter(Boolean)),
      ].slice(0, 3);
      let desc = specialtyCopyForCategory(cat);
      const templated =
        /from this kitchen — made the way regulars expect/i.test(desc);
      if (labels.length >= 2) {
        const list =
          labels.length === 2
            ? `${labels[0]} and ${labels[1]}`
            : `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
        desc = templated
          ? `${list} — ordered here more than anything else on the board.`
          : `${desc} Regulars go for ${list}.`;
      } else if (templated && labels.length === 1) {
        desc = `${labels[0]} leads this section, made to order every service.`;
      } else if (templated) {
        return null;
      }
      return { title: titleCase(cat), desc };
    })
    .filter(Boolean);

  if (items.length < 2) return '';
  chosen
    .slice(0, items.length)
    .forEach(([cat]) => _renderedSpecialtyCategories.add(cat));
  return `
<section class="section taqueria-specialties">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Kitchen signatures',
      title: 'What regulars come back for',
      align: sectionHeadAlign('specialties'),
    })}
    ${ui.stepList({ steps: items.map((item) => ({ title: item.title, body: item.desc })) })}
  </div>
</section>`;
}

function buildAboutTeaser(profile, variant = 'teaser') {
  const plan = ensureContentPlan();
  const headline = plan.aboutHeading;
  // The teaser on the home page and the lede on the about page were the same
  // sentence, so a visitor clicking "Our Story" was shown what they just read.
  // Claim it site-wide for whichever renders first; the other falls back.
  const lead = copyLedger.claim(plan.aboutLead, {
    page: 'index',
    slot: 'about-teaser',
    scope: 'site',
    fallbacks: [(aboutStory.paragraphs || [])[0], aboutStory.lead],
  });
  const img = secureAssetUrl(aboutImage());
  const useSplit = variant === 'split-teaser' || Boolean(img);
  const splitClass = useSplit ? ' about-teaser--split' : '';
  const actions = ui.button({
    // Don't advertise a story the about page cannot tell.
    label: hasVenueNarrative() ? 'Our Story' : 'About Us',
    href: 'about.html',
    variant: 'link',
    iconName: 'arrow',
  });
  const media = img
    ? `<div class="about-teaser-media" data-optional-visual><img src="${esc(img)}" alt="${esc(businessName)}" loading="lazy" decoding="async"${IMG_FALLBACK}></div>`
    : '';
  return `
<section class="section about-teaser${splitClass}">
  <div class="container about-teaser-inner">
    ${media}
    ${ui.sectionHeader({
      kicker: `About ${businessName}`,
      title: headline,
      lede: lead,
      align:
        useSplit ? 'stack' : sectionHeadAlign('about-teaser'),
      actions,
    })}
  </div>
</section>`;
}

function buildHomeMenuBlock(profile) {
  if (profile.hasStructuredMenu) {
    const featured = buildFeaturedSection(4, { variant: 'cards' });
    if (!featured) {
      if (profile.hasMenuBoards) return buildMenuPreviewStrip();
      return '';
    }
    if (profile.hasMenuBoards) {
      // Board thumbnails that link through to the menu, rather than the printed
      // pages themselves — those belong on the menu page, with the menu.
      return featured + buildMenuPreviewStrip();
    }
    return featured;
  }
  if (profile.hasMenuBoards) return buildMenuPreviewStrip();
  if (profile.menuItemCount >= 2) {
    return buildFeaturedSection(Math.min(4, profile.menuItemCount), {
      variant: 'cards',
    });
  }
  return '';
}

function buildFeaturedScrollSection(limit = 6) {
  const items = pickFeatured(flattenMenuItems(), limit);
  if (items.length < 2) return buildFeaturedSection(Math.min(3, limit));
  const plan = ensureContentPlan();
  const title = plan.featuredHeadingFor(items);
  const cards = items
    .map((item) => {
      const image = resolveMenuItemImage(item);
      const desc = itemDescription(item);
      return ui.mediaCard({
        image,
        alt: item.name,
        title: item.name,
        meta: item.category || '',
        body: desc ? (desc.length > 90 ? `${desc.slice(0, 87)}…` : desc) : '',
        footer: ui.price({ value: formatPrice(item.price) }),
        extraClass: `featured-scroll-card menu-item-trigger${image ? '' : ' featured-scroll-card--no-media'}`,
        rawAttrs: menuItemDataAttrs(item, image),
        role: 'button',
        tabindex: '0',
        ratio: '4/3',
      });
    })
    .join('');
  return `
<section class="section featured-scroll-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'From the Kitchen',
      title,
      align: sectionHeadAlign('featured-scroll', ['stack', 'split']),
      actions: ui.button({
        label: 'Full Menu',
        href: 'menu.html',
        variant: 'link',
        iconName: 'arrow',
      }),
    })}
    <div class="featured-scroll-track">${cards}</div>
  </div>
</section>`;
}

/**
 * Show real photography that no editorial slot claimed.
 *
 * Leftover venue and food photos used to end up either unused or collapsed into
 * a "view menu board photos" accordion. Menu boards stay with the menu — they
 * are documents to read — but genuine photos of the place and the food belong
 * where people will actually see them.
 */
function buildVenueGallery(limit = 6) {
  const images = (imagePlan?.getGalleryImages?.(limit) || [])
    .map((url) => upgradeImageQuality(url) || url)
    .filter(Boolean);
  // Two photos is a pair, not a gallery; below that it looks like a mistake.
  if (images.length < 3) return '';
  const figures = images
    .map((url, i) =>
      ui.figureFrame({
        image: url,
        alt: `${businessName} photo ${i + 1}`,
        ratio: i % 3 === 0 ? '4/5' : '3/2',
      }),
    )
    .join('\n');
  return `
<section class="section venue-gallery">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Inside',
      title: `A look around ${businessName}`,
      align: sectionHeadAlign('gallery'),
    })}
    <div class="venue-gallery-grid">${figures}</div>
  </div>
</section>`;
}

function buildHomeContent() {
  const profile = detectSiteProfile();
  const plan = siteConfig.homeSectionPlan;
  const sectionFns = {
    hero: () => buildHero(),
    location: () => buildLocationBar(),
    menu: () => buildHomeMenuBlock(profile),
    specialties: () => buildTaqueriaSpecialties(profile),
    trust: () => (profile.hasTrustStats ? buildTrust() : ''),
    about: (variant) => buildAboutTeaser(profile, variant),
    featured: (variant) =>
      buildFeaturedSection(siteConfig.layout === 'minimal' ? 2 : 3, {
        variant: variant || 'cards',
      }),
    'featured-scroll': () => buildFeaturedScrollSection(6),
    services: () => buildServicesSection(3),
    'menu-boards': () => buildMenuPreviewStrip(),
    catering: () => buildCateringSection({ compact: true }),
    gallery: () => buildVenueGallery(),
    locations: () => buildLocationsSection({ variant: 'home' }),
  };

  const descriptors =
    Array.isArray(plan) && plan.length
      ? plan
      : (siteConfig.homeSections || ['hero', 'about', 'location']).map(
          (id) => ({
            id,
            variant: 'default',
          }),
        );

  return descriptors
    .map((entry) => {
      const id = typeof entry === 'string' ? entry : entry.id;
      const variant = typeof entry === 'string' ? 'default' : entry.variant;
      const fn = sectionFns[id];
      let html = fn ? fn(variant) || '' : '';
      // If a planned commerce/story section comes back empty, substitute a
      // real alternate instead of leaving a structural hole.
      if (!html && id !== 'hero') {
        const fallbacks = ['about', 'location', 'services', 'specialties'];
        for (const alt of fallbacks) {
          if (alt === id) continue;
          const altFn = sectionFns[alt];
          if (!altFn) continue;
          html = altFn('default') || '';
          if (html) break;
        }
      }
      return html;
    })
    .join('');
}

// Section openers are a variation axis of their own: the same content reads
// differently stacked, split, or centered. The choice is seeded per venue and
// per section so no two generated sites share a rhythm of headers.
const SECTION_ALIGNS = ['stack', 'split', 'center'];

function sectionHeadAlign(key, allowed = SECTION_ALIGNS) {
  const seed = hashSeed(
    `${businessName}::head::${key}::${siteConfig.layout || ''}`,
  );
  return allowed[seed % allowed.length];
}

function buildTrust() {
  if (!extractedTrustStats.length) return '';
  const stats = extractedTrustStats
    .map((s) => ui.statBlock({ value: s.value, label: s.label }))
    .join('');
  return `
<section class="trust">
  <div class="container trust-grid">${stats}
  </div>
</section>`;
}

function buildFeaturedSection(limit = 3, opts = {}) {
  const pool = flattenMenuItems();
  const menuItems = pickFeatured(pool, limit);
  if (menuItems.length < 2) {
    // Never invent a specialty rail. Show what we can actually verify.
    return buildServicesSection(limit);
  }

  const plan = ensureContentPlan();
  const title = plan.featuredHeadingFor(menuItems);
  const eyebrow = plan.facts.city ? `${plan.facts.city} picks` : 'Order ahead';
  const blurb = plan.menuIntro;
  const compact = opts.variant === 'compact-cards';
  const cards = menuItems.map((item) => buildMenuCard(item)).join('');
  // Venues with no dish photography render this as text-only cards. Where a
  // printed page is spare, it goes here — the home page's one piece of menu
  // imagery — rather than being held for a board strip this composition never
  // renders, which left the photo unused anywhere on the site.
  const printedPage = menuItems.some((item) => itemHasImage(item))
    ? ''
    : homeBoardPage();
  return `
<section class="section menu-preview-block menu-preview-block--items${compact ? ' menu-preview-block--compact' : ''}">
  <div class="container">
    ${ui.sectionHeader({
      kicker: eyebrow,
      title,
      lede: blurb,
      align: sectionHeadAlign('featured', ['stack', 'split']),
      actions: ui.button({
        label: 'See Full Menu',
        href: 'menu.html',
        variant: 'outline',
        iconName: 'arrow',
      }),
    })}
    <div class="menu-card-grid menu-card-grid--featured">${cards}</div>
    ${
      printedPage
        ? `<div class="printed-menu-single printed-menu-single--home">${buildPrintedPageFigure(printedPage, { caption: 'Our printed menu — tap through for the full list' })}</div>`
        : ''
    }
  </div>
</section>`;
}

function buildServicesSection(limit = 0) {
  let cardsData = buildServices();
  if (limit > 0) cardsData = cardsData.slice(0, limit);

  if (cardsData.length < 2) {
    const plan = ensureContentPlan();
    // This banner stands in for a services grid, so it must not recite the
    // about lead that the teaser or about page already uses.
    const body = copyLedger.claim(plan.aboutLead, {
      page: 'index',
      slot: 'visit-us',
      scope: 'site',
      fallbacks: [
        plan.menuIntro,
        (aboutStory.paragraphs || [])[0],
        aboutStory.lead,
      ],
    });
    if (!body) return '';
    return `
<section class="section">
  <div class="container">
    ${ui.ctaBanner({
      kicker: businessName,
      title: 'Visit Us',
      body,
      actions: `${ui.button({
        label: 'View Menu',
        href: 'menu.html',
        variant: 'solid',
        iconName: 'arrow',
      })}${ui.button({
        label: 'Contact & Hours',
        href: 'contact.html',
        variant: 'outline',
        iconName: 'arrow',
      })}`,
    })}
  </div>
</section>`;
  }

  return `
<section class="section">
  <div class="container">
    ${ui.sectionHeader({
      kicker: businessName,
      title: niche.section_titles.services,
      align: sectionHeadAlign('services'),
    })}
    ${ui.stepList({ steps: cardsData.map((c) => ({ title: c.title, body: c.desc })) })}
  </div>
</section>`;
}

function parseCityFromAddress(addr) {
  const t = sanitizeCopy(addr);
  if (!t) return '';
  const statePattern =
    'MI|Michigan|CA|California|TX|Texas|FL|Florida|NY|New York|OH|Ohio|IL|Illinois|GA|Georgia|NC|North Carolina|AZ|Arizona|CO|Colorado|WA|Washington|OR|Oregon|PA|Pennsylvania|VA|Virginia|TN|Tennessee|IN|Indiana|MO|Missouri|WI|Wisconsin|MN|Minnesota|MA|Massachusetts|MD|Maryland|SC|South Carolina|AL|Alabama|LA|Louisiana|KY|Kentucky|OK|Oklahoma|CT|Connecticut|IA|Iowa|MS|Mississippi|AR|Arkansas|KS|Kansas|UT|Utah|NV|Nevada|NM|New Mexico|NE|Nebraska|WV|West Virginia|ID|Idaho|HI|Hawaii|NH|New Hampshire|ME|Maine|MT|Montana|RI|Rhode Island|DE|Delaware|SD|South Dakota|ND|North Dakota|AK|Alaska|VT|Vermont|WY|Wyoming|DC';
  const cityMatch = t.match(
    new RegExp(
      `,\\s*([^,]+?),\\s*(?:${statePattern})(?:\\s+\\d{5})?\\s*$`,
      'i',
    ),
  );
  if (cityMatch) return cityMatch[1].trim();
  const stateMatch = t.match(
    new RegExp(`([\\s\\S]+?)\\s+(?:${statePattern})(?:\\s+\\d{5})?\\s*$`, 'i'),
  );
  if (!stateMatch) return '';
  const chunk = stateMatch[1].trim();
  const words = chunk.split(/\s+/);
  const streetSuffix =
    /^(st|street|ave|avenue|rd|road|blvd|drive|dr|ln|lane|way|ct|court|pl|place|sw|se|nw|ne)$/i;
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i].replace(/,$/, '');
    if (!streetSuffix.test(w) && !/^\d/.test(w) && w.length > 2) return w;
  }
  return (words[words.length - 1] || '').replace(/,$/, '');
}

function cuisineDescriptor() {
  switch (siteConfig.subtype) {
    case 'mexican':
      return {
        noun: 'Mexican food',
        kind: 'neighborhood Mexican restaurant',
        specialties: 'tacos, burritos, and homestyle plates',
      };
    case 'coffee':
      return {
        noun: 'coffee',
        kind: 'specialty coffee shop',
        specialties: 'single-origin pours, espresso, and fresh bites',
      };
    case 'bbq':
      return {
        noun: 'barbecue',
        kind: 'barbecue joint',
        specialties: 'slow-smoked meats and house sides',
      };
    case 'pizza':
      return {
        noun: 'pizza',
        kind: 'pizzeria',
        specialties: 'hand-tossed pies made to order',
      };
    case 'seafood':
      return {
        noun: 'fresh seafood',
        kind: 'seafood kitchen',
        specialties: 'fish baskets, dinners, and seafood by the pound',
      };
    case 'bakery':
      return {
        noun: 'baked goods',
        kind: 'neighborhood bakery',
        specialties: 'fresh bread, pastries, and custom orders',
      };
    case 'brewery':
      return {
        noun: 'craft beer and food',
        kind: 'brewery and taproom',
        specialties: 'house-brewed beer and a scratch kitchen',
      };
    default: {
      const items = flattenMenuItems();
      const blob = items.map((i) => `${i.name} ${i.category}`).join(' ').toLowerCase();
      if (/\b(breakfast|omelette|pancake|toast)\b/.test(blob)) {
        return {
          noun: 'breakfast',
          kind: 'neighborhood breakfast kitchen',
          specialties: 'omelettes, eggs to order, and breakfast sandwiches',
        };
      }
      return {
        noun: 'great food',
        kind: 'neighborhood restaurant',
        specialties: 'dishes made fresh to order',
      };
    }
  }
}

function buildVenueHistoryLead() {
  const plan = ensureContentPlan();
  if (plan.aboutLead) return plan.aboutLead;
  const addr = primaryAddress();
  const city = parseCityFromAddress(addr);
  const year = venueFacts.year_started || venueFacts.founded || '';
  const { noun, specialties } = cuisineDescriptor();
  if (year && city && businessName) {
    return `${businessName} has been part of ${city} since ${year}, known locally for ${specialties}.`;
  }
  if (city && businessName) {
    return `${businessName} cooks ${noun} in ${city}, known locally for ${specialties}.`;
  }
  return '';
}

function buildVenueAboutParagraphs() {
  const places = venueLocations();
  const { kind, specialties } = cuisineDescriptor();
  const city =
    parseCityFromAddress(primaryAddress()) ||
    places.map((p) => parseCityFromAddress(p)).find(Boolean) ||
    '';
  const streets = places
    .map((p) =>
      String(p)
        .split(',')[0]
        .replace(/^\d{1,5}\s+/, '')
        .trim(),
    )
    .filter(Boolean);
  const paras = [];
  if (places.length >= 2 && city) {
    paras.push(
      `${businessName} is a ${kind} in ${city}, with kitchens on ${streets.slice(0, 3).join(' and ')}.`,
    );
  } else if (city) {
    const year = venueFacts.year_started || venueFacts.founded || '';
    paras.push(
      year
        ? `${businessName} opened in ${city} in ${year} and still serves ${specialties} made to order.`
        : `${businessName} is a ${kind} in ${city}, serving ${specialties} made to order.`,
    );
  } else if (businessName) {
    paras.push(
      `${businessName} is a ${kind}, serving ${specialties} made to order.`,
    );
  }
  const dishes = flattenMenuItems()
    .map((i) => i.name)
    .filter((n) => n && n.length > 2)
    .slice(0, 3);
  if (dishes.length >= 2) {
    paras.push(
      `Regulars know the kitchen for ${dishes.slice(0, 2).join(' and ')}${dishes[2] ? `, plus ${dishes[2]}` : ''} — plated to order, not pulled from a steam table.`,
    );
  }
  const phone = resolvedContact.phone || '';
  if (city && phone) {
    paras.push(
      `Call ${phone} or stop in ${city} — the dining room is the easiest way to see what's on tonight.`,
    );
  } else if (phone) {
    paras.push(
      `Questions about the menu or pickup? Call ${phone} and the staff will point you to the right plate.`,
    );
  }
  return paras.filter((p) => p && !isJunkCopy(p) && !isAggregatorCopy(p));
}

function buildAboutContent() {
  const img = secureAssetUrl(aboutImage());
  const paragraphs = (aboutStory.paragraphs || [])
    .map(sanitizeCopy)
    .filter(
      (p) =>
        p.length > 40 &&
        !isJunkCopy(p) &&
        !isAggregatorCopy(p) &&
        !isRetailProductCopy(p),
    );
  const origins = sanitizeCopy(brandIntel.origins || '');
  const venueLead = buildVenueHistoryLead();
  const plan = ensureContentPlan();
  let lead =
    sanitizeCopy(aboutStory.lead) ||
    plan.aboutLead ||
    (origins && !isAggregatorCopy(origins) ? origins : '') ||
    paragraphs[0] ||
    venueLead ||
    buildVenueAboutParagraphs()[0] ||
    (isAggregatorCopy(displayUsp) ? '' : displayUsp);
  if (
    isJunkCopy(lead) ||
    isAggregatorCopy(lead) ||
    /\\\\.*\$\d|^\s*-\s*\\\\/.test(lead) ||
    isRetailProductCopy(lead)
  ) {
    lead =
      paragraphs.find((p) => !isJunkCopy(p) && !isAggregatorCopy(p)) ||
      plan.aboutLead ||
      venueLead ||
      (origins && !isAggregatorCopy(origins) ? origins : '') ||
      plan.heroLead;
  }
  // The about page is the destination for "Our Story", so it must not open with
  // a sentence the home page already showed. Claim site-wide and fall back to
  // this venue's own story paragraphs before reusing planned copy.
  lead =
    copyLedger.claim(lead, {
      page: 'about',
      slot: 'about-lead',
      scope: 'site',
      fallbacks: [
        paragraphs.find((p) => !isJunkCopy(p) && !isAggregatorCopy(p)),
        venueLead,
        origins && !isAggregatorCopy(origins) ? origins : '',
      ],
    }) || lead;

  const rest = paragraphs.filter((p) => p !== lead);
  if (
    origins &&
    !isAggregatorCopy(origins) &&
    !rest.includes(origins) &&
    origins !== lead
  ) {
    rest.unshift(origins);
  }
  if (rest.length < 1 && plan.aboutLead && plan.aboutLead !== lead) {
    rest.push(plan.aboutLead);
  } else if (rest.length < 1 && venueLead && venueLead !== lead) {
    rest.push(venueLead);
  }
  for (const extra of buildVenueAboutParagraphs()) {
    if (extra && extra !== lead && !rest.includes(extra)) rest.push(extra);
  }
  // Never restate the lede in the body.
  const bodyParas = rest
    .filter((p) => !copyLedger.isTaken(p, { page: 'about' }))
    .slice(0, 3);
  if (bodyParas.length < 1) {
    for (const extra of buildVenueAboutParagraphs()) {
      if (extra && extra !== lead) {
        bodyParas.push(extra);
        break;
      }
    }
  }
  if (!lead) {
    const subLabel =
      brandData?.niche_label || brandData?.detected_industry || 'restaurant';
    lead =
      bodyParas[0] ||
      venueLead ||
      `${businessName} is a local ${subLabel} proudly serving the community.`;
  }
  bodyParas.forEach((p) =>
    copyLedger.record(p, { page: 'about', slot: 'about-body' }),
  );
  const highlights = (aboutStory.highlights || []).slice(0, 3);

  const paraHtml = bodyParas.map((p) => `<p>${esc(p)}</p>`).join('');
  const aboutClass =
    siteConfig.layout === 'taqueria' ? ' about-hero--taqueria' : '';
  const media = img
    ? `<div class="about-visual" data-optional-visual><img src="${esc(img)}" alt="About ${esc(businessName)}" loading="lazy" decoding="async"${IMG_FALLBACK}></div>`
    : '';
  const body = `<div class="about-copy">
      ${ui.sectionHeader({
        kicker: aboutSectionKicker(lead, bodyParas),
        title: businessName,
        lede: lead,
        align: 'stack',
      })}
      <div class="content-text">${paraHtml}</div>
    </div>`;

  return `
<section class="section about-hero${aboutClass}">
  <div class="container${img ? '' : ' about-noart'}">
    ${ui.splitFeature({
      media,
      body,
      reverse: siteConfig.layoutVariant === 'b',
      sticky: !!img && bodyParas.length > 1,
    })}
  </div>
</section>
${siteConfig.layout === 'taqueria' ? buildLocationBar() + buildTaqueriaSpecialties(detectSiteProfile(), { avoidUsed: true }) : ''}
${
  highlights.length
    ? `<section class="section about-values"><div class="container">
        ${ui.sectionHeader({
          kicker: 'What guides us',
          title: 'Built into every service',
          align: sectionHeadAlign('about-values'),
        })}
        ${ui.stepList({ steps: highlights.map((h) => ({ title: h.title, body: h.body })) })}
      </div></section>`
    : ''
}
${buildAboutPrintedPage()}`;
}

// A narrative needs something a story has: a beginning, people, a place with
// history. These are the markers that separate "in 2010 the family opened a
// taqueria on Division Ave" from "we serve Mexican food with a point of view".
const NARRATIVE_MARKERS =
  /\b(?:since|founded|opened|started|began|established|for over|years ago|generation|family|grew up|our grandmother|grandfather|tradition passed|first (?:store|shop|location|cafe|restaurant))\b|\b(?:19|20)\d{2}\b/i;

/**
 * Label the about section honestly.
 *
 * The heading said "Our Story" above a single positioning statement — a promise
 * the page did not keep. Only claim a story when the copy actually tells one;
 * otherwise say what the section really is.
 */
function tellsAStory(lead, bodyParas = []) {
  const narrativeText = [lead, ...bodyParas].filter(Boolean).join(' ');
  return (
    NARRATIVE_MARKERS.test(narrativeText) &&
    // One marker inside a single short line is a claim, not a story.
    (bodyParas.length > 0 || narrativeText.split(/\s+/).length > 28)
  );
}

/** Does this venue have narrative copy anywhere, for link labels decided early? */
function hasVenueNarrative() {
  const paras = (aboutStory.paragraphs || []).filter((p) => !isJunkCopy(p));
  return tellsAStory(
    sanitizeCopy(aboutStory.lead) || '',
    [...paras, sanitizeCopy(brandIntel.origins || '')].filter(Boolean),
  );
}

function aboutSectionKicker(lead, bodyParas = []) {
  const hasNarrative = tellsAStory(lead, bodyParas);
  // Plain "About" rather than "About <name>": the title underneath is already
  // the venue name, and repeating it reads like a template.
  return hasNarrative ? 'Our Story' : 'About';
}

function resolveFormAction(email) {
  if (formspreeHash) {
    return {
      action: formspreeHash.startsWith('http')
        ? formspreeHash
        : `https://formspree.io/f/${formspreeHash}`,
      method: 'POST',
    };
  }
  // mailto: only works reliably as GET; POST is silently ignored by most browsers.
  if (email) return { action: `mailto:${email}`, method: 'GET' };
  return { action: '', method: 'GET', disabled: true };
}

function buildContactSection() {
  const email = displayContactEmail();
  const cleanAddress = (() => {
    let addr = sanitizeCopy(resolvedContact.address || '');
    if (
      !addr ||
      /ALL RIGHTS|SHOPIFY|YOUR CART|ECOMMERCE|don't have any|\]\(|https?:\/\//i.test(
        addr,
      )
    )
      return '';
    addr = addr.replace(/\s+INFO@.*$/i, '');
    const zipEnd = addr.match(/\d{5}(?:-\d{4})?/);
    if (zipEnd) addr = addr.slice(0, zipEnd.index + zipEnd[0].length);
    if (
      !/\b(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Drive|Dr|Ln|Lane|Way|Ct|SW|SE|NW|NE)\b/i.test(
        addr,
      ) &&
      !/\d{1,5}\s+\d/.test(addr)
    )
      return '';
    return addr.trim();
  })();
  const cleanPhone = (() => {
    const p = resolvedContact.phone || '';
    if (!p || p.startsWith('(171)') || p.startsWith('(000)')) return '';
    const digits = p.replace(/\D/g, '');
    if (digits.length === 10) {
      return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    return /^\(\d{3}\) \d{3}-\d{4}$/.test(p) ? p : '';
  })();

  const multiLocation = hasMultipleLocations();
  const mapsUrl = cleanAddress
    ? `https://maps.google.com/?q=${encodeURIComponent(cleanAddress)}`
    : '';
  const telHref = cleanPhone ? `tel:${cleanPhone.replace(/\D/g, '')}` : '';
  const contactPhoto =
    upgradeImageQuality(imagePlan?.getContactImage?.() || '') || '';

  const visitRows = [
    cleanAddress
      ? `<div class="visit-row">
          <span class="visit-label">${esc(multiLocation ? `${locationLabel(cleanAddress, 0)} location` : 'Address')}</span>
          <a class="visit-value" href="${esc(mapsUrl)}" target="_blank" rel="noopener">${esc(cleanAddress)}</a>
        </div>`
      : '',
    cleanPhone
      ? `<div class="visit-row">
          <span class="visit-label">Phone</span>
          <a class="visit-value" href="${esc(telHref)}">${esc(cleanPhone)}</a>
        </div>`
      : '',
    resolvedContact.hours
      ? `<div class="visit-row">
          <span class="visit-label">Hours</span>
          <span class="visit-value">${esc(resolvedContact.hours)}</span>
        </div>`
      : '',
    (venueFacts.happy_hour && (venueFacts.happy_hour.window || (venueFacts.happy_hour.specials || []).length))
      ? `<div class="visit-row">
          <span class="visit-label">Happy hour</span>
          <span class="visit-value">${esc(
            [
              [venueFacts.happy_hour.days, venueFacts.happy_hour.window].filter(Boolean).join(' '),
              ...(venueFacts.happy_hour.specials || [])
                .slice(0, 3)
                .map((row) => `${row.day}: ${row.offer}`),
            ]
              .filter(Boolean)
              .join(' · '),
          )}</span>
        </div>`
      : '',
    (venueFacts.amenities || []).length
      ? `<div class="visit-row">
          <span class="visit-label">At the bar</span>
          <span class="visit-value">${esc((venueFacts.amenities || []).join(' · '))}</span>
        </div>`
      : '',
    email
      ? `<div class="visit-row">
          <span class="visit-label">Email</span>
          <a class="visit-value" href="mailto:${esc(email)}">${esc(email)}</a>
        </div>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const photoBlock = contactPhoto
    ? `<figure class="visit-photo">
        <img src="${esc(contactPhoto)}" alt="${esc(businessName)} building" loading="lazy">
        ${cleanAddress ? `<figcaption>${esc(cleanAddress)}</figcaption>` : ''}
      </figure>`
    : cleanAddress
      ? `<div class="map-embed visit-map"><iframe title="Map" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${encodeURIComponent(cleanAddress)}&amp;output=embed"></iframe></div>`
      : '';

  return `
<section class="section visit-section">
  <div class="container visit-grid">
    <div class="visit-visual">
      ${photoBlock || `<div class="visit-photo visit-photo--empty" aria-hidden="true"></div>`}
    </div>
    <div class="visit-details">
      ${ui.sectionHeader({
        kicker: 'Find us',
        title: businessName,
        lede:
          cleanAddress || cleanPhone
            ? 'Stop in, call ahead, or use the address below.'
            : 'Reach the restaurant using the details below.',
        align: 'stack',
      })}
      <div class="visit-card">
        ${visitRows || '<p class="contact-fallback">Visit us in person — details will be posted here.</p>'}
      </div>
    </div>
  </div>
</section>
${buildLocationsSection({ variant: 'contact' })}`;
}

function buildMenuPageFooter() {
  if (
    siteConfig.layout === 'taqueria' ||
    siteConfig.layout === 'gallery' ||
    siteConfig.layout === 'minimal'
  ) {
    return buildLocationBar();
  }
  return buildMenuPageCta();
}

// ── Multi-Page Assembly ────────────────────────────────────

const baseTemplatePath = path.join(
  ENGINE_ROOT,
  'templates',
  'master-site',
  'base.html',
);
const baseTemplate = fs.readFileSync(baseTemplatePath, 'utf8');

getOrganizedMenu();
initImagePlacementPlan();
// Layout selection must see confidence-filtered image assignments. Finalizing
// before the plan caused category placeholders to inflate dish-photo coverage
// and select image-heavy recipes with no verified item photos.
finalizeSiteDesign();

/**
 * Reserve the venue's story copy for the about page before anything renders.
 *
 * Pages are built in nav order, so the home page's about teaser used to claim
 * the story lead first and the about page — where a reader arrives expecting
 * exactly that copy — was left repeating it. Reserving inverts the priority:
 * the about page keeps its lede and the teaser finds another line or shows
 * just its heading and link.
 */
function reserveOwnedCopy() {
  const plan = ensureContentPlan();
  // The hero owns the positioning line. Without this the about page happily
  // opened with the same sentence the visitor just read on the home page.
  for (const text of [displayUsp, plan.heroLead]) {
    if (text && !isJunkCopy(text))
      copyLedger.reserve(text, { slot: 'hero-lede' });
  }
  for (const text of [sanitizeCopy(aboutStory.lead), plan.aboutLead]) {
    if (text && !isJunkCopy(text))
      copyLedger.reserve(text, { slot: 'about-lead' });
  }
}

function buildDrinksContent() {
  const drinkSections = validMenuSections().filter((section) =>
    /drink|beverage|beer|wine|cocktail|coffee|tea|happy/i.test(
      section.category || '',
    ),
  );
  const items =
    drinkSections.flatMap((s) =>
      (s.items || []).map((i) => ({ ...i, category: s.category })),
    ) ||
    flattenMenuItems().filter((i) =>
      /drink|beverage|beer|wine|cocktail|soda|coffee|tea|shake|margarita|draft|pint/i.test(
        `${i.category || ''} ${i.name || ''}`,
      ),
    );
  if (items.length < 2) return buildMenuContent();
  const byCat = {};
  for (const item of items) {
    const cat = item.category || 'Drinks';
    if (!byCat[cat]) byCat[cat] = [];
    byCat[cat].push(item);
  }
  const happy = venueFacts.happy_hour || {};
  const happyBlock =
    happy.window || (happy.specials || []).length
      ? `
<section class="section">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Specials',
      title: 'Happy hour',
      lede: [happy.days, happy.window].filter(Boolean).join(' · ') || 'Weekday drink specials.',
      align: 'stack',
    })}
    ${(happy.specials || [])
      .slice(0, 7)
      .map(
        (row) =>
          `<p class="visit-value"><strong>${esc(row.day)}</strong> — ${esc(row.offer)}</p>`,
      )
      .join('')}
  </div>
</section>`
      : '';
  return `
${happyBlock}
<section class="section menu-main-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: brandMetaLabel(),
      title: 'Drinks',
      lede:
        siteConfig.subtype === 'pub'
          ? 'Cold bottles, drafts, and wells from the bar.'
          : `Drinks from ${businessName}.`,
      align: 'stack',
    })}
    ${Object.entries(byCat)
      .map(
        ([cat, catItems]) => `
      <div class="menu-section">
        <div class="menu-section-head"><h3>${esc(cat)}</h3></div>
        <div class="menu-card-grid">
          ${catItems.map((item) => buildMenuCard(item, { teaser: itemListDescription(item) })).join('')}
        </div>
      </div>`,
      )
      .join('')}
  </div>
</section>`;
}

function buildPageDefinitions() {
  const plan =
    siteConfig.pagePlan ||
    planPages(siteConfig.siteProfile || detectSiteProfile());
  reserveOwnedCopy();
  const builders = {
    index: () => ({
      id: 'index',
      title: 'Home',
      description: (contentPlan && contentPlan.metaDescription) || displayUsp,
      content: buildHomeContent(),
    }),
    menu: () => ({
      id: 'menu',
      title: siteConfig.menu_label || 'Menu',
      description:
        (contentPlan && contentPlan.menuIntro) ||
        `Explore the menu at ${businessName}.`,
      content: buildMenuContent() + buildMenuPageFooter(),
    }),
    drinks: () => ({
      id: 'drinks',
      title: 'Drinks',
      description: `Drinks and happy hour at ${businessName}.`,
      content: buildDrinksContent(),
    }),
    about: () => ({
      id: 'about',
      title: 'About',
      description:
        (contentPlan && contentPlan.aboutLead) ||
        `The story behind ${businessName}.`,
      content: buildAboutContent(),
    }),
    catering: () => ({
      id: 'catering',
      title: 'Catering',
      description: `Catering and group orders from ${businessName}.`,
      content: buildCateringPage(),
    }),
    contact: () => ({
      id: 'contact',
      title: 'Contact',
      description: `Hours, location, and contact for ${businessName}.`,
      content: buildContactSection(),
    }),
  };
  return plan
    .map((p) => (builders[p.id] ? builders[p.id]() : null))
    .filter(Boolean);
}

const pages = buildPageDefinitions();

function buildMenuPageCta() {
  const profile = siteConfig.siteProfile || detectSiteProfile();
  const supportsReservations = profile.hasReservations;
  const phone = resolvedContact.phone || '';
  const href = supportsReservations
    ? 'contact.html'
    : phone
      ? `tel:${phone.replace(/\D/g, '')}`
      : 'contact.html';
  const heading = supportsReservations ? 'Plan your visit' : 'Ready to order?';
  const body = supportsReservations
    ? 'Contact us to request a table. We’ll confirm availability directly.'
    : phone
      ? 'Call the restaurant for current availability, pickup timing, and menu questions.'
      : 'Get in touch for current availability and menu questions.';
  const label = supportsReservations
    ? 'Request a Reservation'
    : phone
      ? `Call ${phone}`
      : 'Contact Us';
  return `
<section class="section">
    <div class="container">
        ${ui.ctaBanner({
          kicker: businessName,
          title: heading,
          body,
          actions: ui.button({
            label,
            href,
            variant: 'solid',
            size: 'lg',
            iconName: supportsReservations || !phone ? 'arrow' : 'phone',
          }),
        })}
    </div>
</section>`;
}

function menuBoardImages() {
  // Curated static menus must not inject aggregator menu-board screenshots
  // (they reappear between every category and look like a render loop).
  if (fisheryLocked || entities._static_menu) return [];
  if (imagePlan) return imagePlan.getMenuBoards(8);
  return (entities.images || [])
    .map((u) => secureAssetUrl(normalizeShopifyImageUrl(u) || u))
    .filter((u) => u && isMenuBoardImage(u))
    .filter((u, i, arr) => arr.indexOf(u) === i)
    .slice(0, 8);
}

/** The menu section a board photo demonstrably shows, as a display name. */
function boardCategoryName(url) {
  const key = imagePlan?.getBoardSection?.(url) || '';
  if (!key) return '';
  const match = (getOrganizedMenu().categories || []).find(
    (section) =>
      resolveCategoryKey({
        category: section.category,
        name: section.category,
      }) === key,
  );
  return match?.category || '';
}

function unplacedMenuBoards() {
  if (imagePlan?.getUnplacedBoards) return imagePlan.getUnplacedBoards(8);
  return menuBoardImages();
}

/**
 * Deal the printed-menu photos out across the site, one photo per place.
 *
 * Stacking every board in a single rail meant a visitor met the whole set at
 * once and saw nothing else afterwards, and the home page re-showed the photos
 * the menu page already had. Boards that name their section are placed with it;
 * these are the unnamed pages, shared between the home page, the gaps between
 * menu categories, and the about page.
 *
 * Claimed lazily, in page render order (index, menu, about), rather than
 * assigned up front: a slot that turns out not to render — the home preview is
 * only present in some home compositions — would otherwise take a photo with it
 * and leave it unused anywhere on the site.
 */
function boardClaims() {
  if (!boardClaimState) {
    boardClaimState = { used: new Set(), home: null, menu: null, about: null };
  }
  return boardClaimState;
}

function remainingBoardPages() {
  const claimed = boardClaims().used;
  return unplacedMenuBoards().filter((url) => !claimed.has(url));
}

/** The home page's single page, or '' when there is too little to share. */
function homeBoardPage() {
  const state = boardClaims();
  if (state.home !== null) return state.home;
  const pool = remainingBoardPages();
  // One page on its own belongs with the menu, not teasing it from the home
  // page, since showing it in both places is the repetition we are removing.
  state.home = pool.length >= 2 ? pool[0] : '';
  if (state.home) state.used.add(state.home);
  return state.home;
}

/** Pages spaced through the menu, keeping one back for the about page. */
function menuBoardPages() {
  const state = boardClaims();
  if (state.menu !== null) return state.menu;
  const pool = remainingBoardPages();
  const heldForAbout = pool.length >= 2 ? pool[pool.length - 1] : '';
  state.menu = pool.filter((url) => url !== heldForAbout);
  state.menu.forEach((url) => state.used.add(url));
  return state.menu;
}

function aboutBoardPage() {
  const state = boardClaims();
  if (state.about !== null) return state.about;
  const pool = remainingBoardPages();
  state.about = pool.length ? pool[pool.length - 1] : '';
  if (state.about) state.used.add(state.about);
  return state.about;
}

/** Page number as printed order, so captions match across every placement. */
function boardPageNumber(url) {
  const index = menuBoardImages().findIndex((u) => u === url);
  return index >= 0 ? index + 1 : 0;
}

function buildPrintedPageFigure(url, { extraClass = '', caption = '' } = {}) {
  if (!url) return '';
  const number = boardPageNumber(url);
  return ui.figureFrame({
    image: url,
    alt: `Page ${number} of the printed ${businessName} menu`,
    caption:
      caption || `Printed menu · page ${String(number).padStart(2, '0')}`,
    ratio: '3/4',
    extraClass: ['printed-menu-page', extraClass].filter(Boolean).join(' '),
  });
}

/**
 * Join category blocks, spacing the allocated printed pages between them so the
 * menu page breaks up rather than opening with a wall of photos. Captions stay
 * page-numbered: which section a page shows is unknown, and implying otherwise
 * would be a guess.
 */
function withPrintedPages(blocks) {
  const figures = menuBoardPages().map((url) =>
    buildPrintedPageFigure(url, { extraClass: 'printed-menu-inline' }),
  );
  if (!figures.length) return blocks.join('');
  if (!blocks.length) return figures.join('');

  const out = [];
  const step = Math.max(1, Math.round(blocks.length / (figures.length + 1)));
  let next = 0;
  blocks.forEach((block, i) => {
    out.push(block);
    const atGap = (i + 1) % step === 0 && i + 1 < blocks.length;
    if (atGap && next < figures.length) {
      out.push(figures[next]);
      next += 1;
    }
  });
  for (; next < figures.length; next += 1) out.push(figures[next]);
  return out.join('');
}

/**
 * The about page's share of the printed menu — the document the kitchen works
 * from, shown alongside the story rather than with the other pages.
 */
function buildAboutPrintedPage() {
  const url = aboutBoardPage();
  if (!url) return '';
  return `
<section class="section about-printed-menu">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'From the counter',
      title: 'The menu we work from',
      lede: 'The board in the shop, photographed as it hangs. The full list, with prices, is on the menu page.',
      align: sectionHeadAlign('about-printed'),
    })}
    <div class="printed-menu-single">${buildPrintedPageFigure(url)}</div>
    ${ui.button({ label: 'See the full menu', href: 'menu.html', variant: 'outline', iconName: 'arrow' })}
  </div>
</section>`;
}

function buildCategoryNav(categories) {
  if (categories.length < 4) return '';
  return `
<nav class="menu-category-nav" aria-label="Menu categories">
  ${categories
    .map(
      ([cat]) =>
        `<a href="#menu-cat-${esc(slugifyName(cat))}" class="menu-category-nav-link">${esc(cat)}</a>`,
    )
    .join('')}
</nav>`;
}

/**
 * A photographed menu board sitting with the section it depicts.
 *
 * Boards used to be dumped in a single grid at the foot of the menu page, where
 * a reader scrolls past a wall of pictures that relate to nothing near them.
 * Placed here they read as the printed source for the section above.
 */
function buildCategoryBoardFigure(cat, board) {
  if (!board) return '';
  return `<figure class="menu-cat-visual menu-cat-visual--board" data-optional-visual>
        <img src="${esc(board)}" alt="${esc(cat)} section of the printed ${esc(businessName)} menu" loading="lazy" decoding="async"${IMG_FALLBACK}>
        <figcaption>${esc(cat)} on our printed menu</figcaption>
      </figure>`;
}

function buildCategorySectionHeader(cat, items) {
  const lead = categoryLeadDescription(cat);
  const image = resolveMenuCategoryImage(cat);
  // A real photo of the food wins; the photographed board is the fallback so
  // the section still carries the imagery that belongs to it.
  const board = image ? '' : resolveMenuCategoryBoard(cat);
  const media = image
    ? `<div class="menu-cat-visual" data-optional-visual><img src="${esc(image)}" alt="${esc(cat)}" loading="lazy" decoding="async"${IMG_FALLBACK}></div>`
    : board
      ? buildCategoryBoardFigure(cat, board)
      : '';
  return `
    <div class="menu-cat-header${image || board ? ' menu-cat-header--media' : ''}">
      ${media}
      <div class="menu-cat-copy">
        <h3 class="side-menu-category-title">${esc(cat)} <span class="menu-cat-count">${items.length}</span></h3>
        ${lead ? `<p class="side-menu-category-lead">${esc(lead)}</p>` : ''}
      </div>
    </div>`;
}

function buildCategoryShowcaseMenu(allItems) {
  const organized = getOrganizedMenu();
  const categories = organized.categories.map((s) => [s.category, s.items]);
  if (!categories.length) return '';
  const nav = categories.length >= 4 ? buildCategoryNav(categories) : '';
  return `
<section class="section menu-showcase-block menu-size-${organized.size || 'medium'}">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Order Online',
      title: siteConfig.menu_label || 'Menu',
      lede: 'Browse by category — tap any dish to customize and add to cart.',
      align: sectionHeadAlign('category-showcase'),
    })}
    ${nav}
    ${withPrintedPages(
      categories.map(
        ([cat, items]) => `
    <div class="menu-showcase-category" id="menu-cat-${esc(slugifyName(cat))}">
      ${buildCategorySectionHeader(cat, items)}
      <div class="menu-card-grid menu-card-grid--category">
        ${items.map((item) => buildMenuCard(item)).join('')}
      </div>
    </div>`,
      ),
    )}
  </div>
</section>`;
}

function buildCategoryRailMenu(allItems) {
  const organized = getOrganizedMenu();
  const categories = organized.categories.map((s) => [s.category, s.items]);
  if (!categories.length) return '';
  return `
<section class="section menu-rail-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Order Online',
      title: siteConfig.menu_label || 'Menu',
      lede: 'Move through the menu one category at a time.',
      align: sectionHeadAlign('category-rail'),
    })}
    <nav class="menu-category-nav menu-category-nav--sticky" aria-label="Menu categories">
      ${categories
        .map(
          ([cat]) =>
            `<a href="#menu-cat-${esc(slugifyName(cat))}" class="menu-category-nav-link">${esc(cat)}</a>`,
        )
        .join('')}
    </nav>
    ${withPrintedPages(
      categories.map(([cat, items]) => {
        const image = resolveMenuCategoryImage(cat);
        const board = image ? '' : resolveMenuCategoryBoard(cat);
        return `
    <div class="menu-rail-category" id="menu-cat-${esc(slugifyName(cat))}">
      <div class="menu-rail-head">
        ${
          image
            ? `<div class="menu-rail-visual" data-optional-visual><img src="${esc(image)}" alt="${esc(cat)}" loading="lazy"${IMG_FALLBACK}></div>`
            : board
              ? `<div class="menu-rail-visual menu-rail-visual--board" data-optional-visual><img src="${esc(board)}" alt="${esc(cat)} section of the printed menu" loading="lazy"${IMG_FALLBACK}></div>`
              : ''
        }
        <h3>${esc(cat)}</h3>
      </div>
      <div class="menu-rail-track">
        ${items
          .map((item) => {
            const img = resolveMenuItemImage(item);
            return ui.mediaCard({
              image: img,
              alt: item.name,
              title: item.name,
              meta: cat,
              footer: `${ui.price({ value: formatPrice(item.price) })}${
                formatPrice(item.price)
                  ? ui.button({
                      label: 'Add',
                      variant: 'solid',
                      size: 'sm',
                      'data-action': 'add-cart',
                    })
                  : ''
              }`,
              extraClass: 'menu-rail-card menu-item-trigger',
              rawAttrs: menuItemDataAttrs(item, img),
              role: 'button',
              tabindex: '0',
            });
          })
          .join('')}
      </div>
    </div>`;
      }),
    )}
  </div>
</section>`;
}

function buildCateringEvidence() {
  const profile = siteConfig.siteProfile || detectSiteProfile();
  const items = flattenMenuItems().filter((i) =>
    /cater|party tray|party pack|platter|family (?:pack|meal)|bulk order|event catering|quince/i.test(
      `${i.name || ''} ${i.category || ''} ${i.desc || ''}`,
    ),
  );
  const storyParas = (aboutStory.paragraphs || [])
    .map((p) => sanitizeCopy(p))
    .filter(
      (p) =>
        p &&
        /cater|event|party|private dining|corporate|wedding|quince/i.test(p),
    );
  const lead =
    storyParas[0] ||
    (profile.cateringTier !== 'none'
      ? `${businessName} brings the same kitchen quality to your event — trays, parties, and group orders built to order.`
      : '');
  return { items, storyParas, lead, tier: profile.cateringTier || 'none' };
}

function buildCateringSection(opts = {}) {
  const evidence = buildCateringEvidence();
  if (evidence.tier === 'none') return '';
  const compact = opts.compact === true || evidence.tier === 'section';
  const phone = resolvedContact.phone;
  const cards = evidence.items
    .slice(0, compact ? 3 : 6)
    .map((item) => buildMenuCard(item))
    .join('');
  return `
<section class="section catering-block${compact ? ' catering-block--compact' : ''}">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Catering',
      title: compact
        ? 'Catering & group orders'
        : `Bring ${businessName} to your event`,
      lede: evidence.lead,
      align: sectionHeadAlign('catering'),
    })}
    ${cards ? `<div class="menu-card-grid menu-card-grid--featured">${cards}</div>` : ''}
    <div class="catering-actions">
      ${
        evidence.tier === 'page'
          ? ui.button({
              label: 'Request Catering Quote',
              href: 'catering.html#catering-inquiry',
              variant: 'solid',
              iconName: 'arrow',
            })
          : ''
      }
      ${
        phone
          ? ui.button({
              label: `Call ${phone}`,
              href: `tel:${phone.replace(/\D/g, '')}`,
              variant: 'outline',
              iconName: 'phone',
            })
          : ui.button({
              label: 'Inquire',
              href: 'contact.html',
              variant: 'outline',
              iconName: 'arrow',
            })
      }
    </div>
  </div>
</section>`;
}

// Occasions carry a short body as well as a title — a grid of bare labels
// reads as filler, and the body is what tells a planner this venue has
// actually done their kind of event.
// Declared as functions, not consts: page definitions are built at module load,
// which runs before any const further down this file initializes.
function occasionLibrary() {
  return [
    {
      match: /corporate|office|business lunch/i,
      title: 'Corporate lunches',
      body: 'Boxed or buffet service for team meetings, trainings, and client days.',
    },
    {
      match: /(?:family|gathering|reunion|graduation)/i,
      title: 'Family gatherings',
      body: 'Reunions, birthdays, and graduations served family-style for a crowd.',
    },
    {
      match: /wedding|quince|celebration|anniversary/i,
      title: 'Weddings & celebrations',
      body: 'Rehearsal dinners, receptions, and quinceañeras with full-service setup.',
    },
    {
      match: /block part|festival|community/i,
      title: 'Block parties',
      body: 'High-volume service for neighborhood events and community gatherings.',
    },
    {
      match: /private (?:dining|event|room)|banquet/i,
      title: 'Private events',
      body: 'Buyouts and private-room dining with a menu planned around your group.',
    },
    {
      match: /holiday|christmas|thanksgiving/i,
      title: 'Holiday parties',
      body: 'Seasonal spreads for staff parties and end-of-year celebrations.',
    },
  ];
}

function defaultOccasions() {
  return [
    {
      title: 'Group orders',
      body: 'Large-format trays for any gathering, ready for pickup on your schedule.',
    },
    {
      title: 'Private events',
      body: 'A menu planned around your headcount, timing, and service style.',
    },
    {
      title: 'Office catering',
      body: 'Recurring or one-off lunches delivered for teams of any size.',
    },
  ];
}

function buildCateringOccasions(storyBlob, tier) {
  const matched = occasionLibrary()
    .filter((o) => o.match.test(storyBlob))
    .map(({ title, body }) => ({ title, body }));
  if (matched.length) return matched;
  return tier === 'page' ? defaultOccasions() : [];
}

// Event-type options offered in the inquiry dropdown, seeded from any occasion
// evidence so the form asks about the events this venue actually serves.
function cateringEventTypes(occasions) {
  const fromEvidence = occasions
    .map((o) => o.title)
    .filter((o) => !/group orders/i.test(o));
  const base = fromEvidence.length
    ? []
    : [
        'Corporate / office catering',
        'Wedding or celebration',
        'Private party',
        'Family gathering',
      ];
  const types = [...new Set([...fromEvidence, ...base])].slice(0, 6);
  types.push('Other event');
  return types;
}

function buildCateringInquiryForm(occasions) {
  const email = displayContactEmail();
  const formEndpoint = resolveFormAction(email);
  const formAction = formEndpoint.action;
  const phone = resolvedContact.phone;
  const eventTypes = cateringEventTypes(occasions);
  const callLine = phone
    ? `<p class="catering-form-alt">Prefer to talk it through? Call <a href="tel:${esc(phone.replace(/\D/g, ''))}">${esc(phone)}</a>.</p>`
    : '';
  const form = !formEndpoint.disabled
    ? `<form class="form catering-form" action="${esc(formAction)}" method="${esc(formEndpoint.method)}"${
        formEndpoint.method === 'GET' ? ' enctype="text/plain"' : ''
      }>
        <input type="hidden" name="_subject" value="Catering inquiry — ${esc(businessName)}">
        <input type="hidden" name="inquiry_type" value="catering">
        <div class="form-row">
          <label class="form-field">
            <span>Your name</span>
            <input type="text" name="name" autocomplete="name" required>
          </label>
          <label class="form-field">
            <span>Phone</span>
            <input type="tel" name="phone" autocomplete="tel" required>
          </label>
        </div>
        <div class="form-row">
          <label class="form-field">
            <span>Email</span>
            <input type="email" name="email" autocomplete="email" required>
          </label>
          <label class="form-field">
            <span>Event type</span>
            <select name="event_type" required>
              <option value="" disabled selected>Select event type</option>
              ${eventTypes.map((type) => `<option value="${esc(type)}">${esc(type)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-row">
          <label class="form-field">
            <span>Event date</span>
            <input type="date" name="event_date">
          </label>
          <label class="form-field">
            <span>Number of guests</span>
            <input type="number" name="guest_count" min="1" inputmode="numeric" placeholder="e.g. 40">
          </label>
        </div>
        <label class="form-field">
          <span>Tell us about your event</span>
          <textarea name="message" rows="4" placeholder="Location, dietary restrictions, service style, and anything else we should plan for." required></textarea>
        </label>
        ${ui.button({ label: 'Send Catering Inquiry', variant: 'solid', type: 'submit', iconName: 'arrow' })}
      </form>`
    : `<div class="contact-fallback-card">
        <h3>Ask about catering</h3>
        <p>${phone ? `Call <a href="tel:${esc(phone.replace(/\D/g, ''))}">${esc(phone)}</a> with your event date and guest count and we'll build the right package.` : "Reach out with your event date and guest count and we'll build the right package."}</p>
      </div>`;
  return `
<section class="section catering-inquiry">
  <div class="container catering-inquiry-grid">
    <div class="catering-inquiry-copy">
      ${ui.sectionHeader({
        kicker: 'Get a quote',
        title: 'Tell us about your event',
        lede: "Share the date, headcount, and what you're planning. We'll follow up with a menu and quote built for your group.",
        align: 'stack',
      })}
      ${callLine}
    </div>
    <div class="catering-inquiry-form">
      ${form}
    </div>
  </div>
</section>`;
}

function buildCateringPage() {
  const evidence = buildCateringEvidence();
  const phone = resolvedContact.phone;
  const storyBlob = [evidence.lead, ...(evidence.storyParas || [])].join(' ');
  const occasions = buildCateringOccasions(storyBlob, evidence.tier);
  const cards = evidence.items.length
    ? evidence.items.map((item) => buildMenuCard(item)).join('')
    : '';
  // The lead already runs as the hero lede; repeating it as the first story
  // paragraph reads as duplicated copy.
  const story = evidence.storyParas
    .filter((p) => p !== evidence.lead)
    .slice(0, 3)
    .map((p) => `<p>${esc(p)}</p>`)
    .join('');
  return `
<section class="section catering-hero">
  <div class="container">
    <span class="eyebrow">Catering</span>
    <h1>Catering from ${esc(businessName)}</h1>
    <p class="lede">${esc(evidence.lead || `${businessName} caters events with the same care as every plate we serve.`)}</p>
    <div class="hero-actions">
      ${
        phone
          ? ui.button({
              label: 'Call to Book',
              href: `tel:${phone.replace(/\D/g, '')}`,
              variant: 'solid',
              size: 'lg',
              iconName: 'phone',
            })
          : ''
      }
      ${ui.button({
        label: 'Request a Quote',
        href: '#catering-inquiry',
        variant: 'outline',
        size: 'lg',
        iconName: 'arrow',
      })}
    </div>
  </div>
</section>
<section class="section">
  <div class="container">
    ${
      occasions.length
        ? `${ui.sectionHeader({
            kicker: 'Occasions',
            title: 'Built for your event',
            lede: `Tell us which of these you're planning and we'll size the menu to match.`,
            align: 'split',
          })}
    ${ui.bentoGrid({
      tiles: occasions.map((o) => ({
        content: ui.mediaCard({ title: o.title, body: o.body }),
        span: occasions.length % 3 === 0 ? 2 : 3,
      })),
    })}`
        : ''
    }
    ${story}
    ${cards ? `<div class="menu-card-grid">${cards}</div>` : ''}
    ${ui.rule({ label: 'How it works' })}
    ${ui.stepList({
      steps: [
        {
          title: 'Send your details',
          body: 'Date, headcount, and the kind of event you\u2019re hosting.',
        },
        {
          title: 'We build the menu',
          body: 'A quote and menu sized to your group, usually the same day.',
        },
        {
          title: 'We handle the rest',
          body: 'Pickup or delivery, set up and ready when your guests arrive.',
        },
      ],
    })}
    <p class="catering-note">Hours and availability vary \u2014 send your details below and we'll plan the right format for your group.</p>
  </div>
</section>
<div id="catering-inquiry">${buildCateringInquiryForm(occasions)}</div>`;
}

function brandMetaLabel() {
  if (siteConfig.subtype === 'pub') return 'Bar & Grill';
  if (siteConfig.subtype === 'brewery') return 'Brewery';
  if (siteConfig.subtype === 'diner') return 'Diner';
  if (siteConfig.profile?.hero?.eyebrow) return siteConfig.profile.hero.eyebrow;
  if (siteConfig.subtype && siteConfig.subtype !== 'default') {
    return String(siteConfig.subtype).replace(/^\w/, (c) => c.toUpperCase());
  }
  return niche.label || 'Restaurant';
}

function buildDynamicNav(activeId) {
  if (fisheryLocked) {
    const phone = fisheryPhoneDisplay();
    return `
<header class="nav nav--minimal" data-nav-style="minimal" data-landing="phone-only">
    <a href="index.html" class="nav-brand" aria-label="${esc(businessName)} home">
      <span class="nav-brand-mark">${esc(businessName)}</span>
      <span class="nav-brand-meta">${esc(brandMetaLabel())}</span>
    </a>
    <div class="nav-actions">
        ${ui.button({
          label: `Call ${phone}`,
          href: fisheryPhoneHref(),
          variant: 'solid',
          size: 'sm',
          extraClass: 'nav-cta nav-cta--phone',
          iconName: 'phone',
        })}
    </div>
</header>`;
  }
  const plan =
    siteConfig.pagePlan ||
    planPages(siteConfig.siteProfile || detectSiteProfile());
  const links = plan
    .map((p) => {
      const href = p.file || `${p.id}.html`;
      const isActive = p.id === activeId;
      return `<a href="${esc(href)}"${isActive ? ' class="active" aria-current="page"' : ''}><span>${esc(p.title)}</span></a>`;
    })
    .join('\n        ');
  const profile = siteConfig.siteProfile || detectSiteProfile();
  const ctaHref = profile.hasStructuredMenu ? 'menu.html' : 'contact.html';
  const ctaLabel = profile.hasStructuredMenu
    ? siteConfig.hero?.secondary_cta || 'View Menu'
    : siteConfig.hero?.primary_cta || 'Contact Us';
  const navStyle = siteConfig.navStyle || 'rail';
  return `
<header class="nav nav--${esc(navStyle)}" data-nav-style="${esc(navStyle)}">
    <a href="index.html" class="nav-brand" aria-label="${esc(businessName)} home">
      <span class="nav-brand-mark">${esc(businessName)}</span>
      <span class="nav-brand-meta">${esc(brandMetaLabel())}</span>
    </a>
    <nav class="nav-links" id="primary-nav" aria-label="Primary navigation">
        ${links}
    </nav>
    <div class="nav-actions">
        <button type="button" class="nav-cart" data-action="toggle-cart" aria-label="Open cart">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6h15l-1.5 9h-12z"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M6 6L5 3H2"/></svg>
            <span class="nav-cart-badge" data-cart-count hidden>0</span>
        </button>
        ${ui.button({
          label: ctaLabel,
          href: ctaHref,
          variant: 'solid',
          size: 'sm',
          extraClass: 'nav-cta',
          iconName: 'arrow',
        })}
        <button type="button" class="nav-toggle" data-action="toggle-nav" aria-label="Open menu" aria-controls="primary-nav" aria-expanded="false">
            <span class="nav-toggle-bar"></span>
            <span class="nav-toggle-bar"></span>
            <span class="nav-toggle-bar"></span>
        </button>
    </div>
</header>`;
}

/**
 * Pick a footer blurb that is not already on the page.
 *
 * The footer used to print the venue positioning line unconditionally, which
 * is the same string the hero shows — so every page said the same sentence
 * twice. Prefer a genuinely different line, and render nothing rather than
 * repeat (the footer still carries the kicker, brand and contact details).
 */
function buildFooterBlurb(pageHtml) {
  const onPage = (text) => {
    const value = String(text || '').trim();
    if (!value) return false;
    return (
      copyLedger.isTaken(value, { page: '__rendered__' }) ||
      pageHtml.includes(esc(value))
    );
  };
  const candidates = [
    displayUsp,
    aboutStory.lead,
    (aboutStory.paragraphs || [])[0],
  ];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (!value || isJunkCopy(value)) continue;
    if (onPage(value)) continue;
    return value;
  }
  return '';
}

function buildDynamicFooter(pageHtml = '') {
  const plan =
    siteConfig.pagePlan ||
    planPages(siteConfig.siteProfile || detectSiteProfile());
  const links = plan
    .map(
      (p) => `<a href="${esc(p.file || `${p.id}.html`)}">${esc(p.title)}</a>`,
    )
    .join('\n            ');
  const contactEntries = [
    resolvedContact.phone
      ? {
          label: 'Call',
          value: resolvedContact.phone,
          iconName: 'phone',
          html: `<a href="tel:${esc(resolvedContact.phone.replace(/\D/g, ''))}">${esc(resolvedContact.phone)}</a>`,
        }
      : null,
    resolvedContact.address
      ? { label: 'Visit', value: resolvedContact.address, iconName: 'pin' }
      : null,
    resolvedContact.hours
      ? { label: 'Hours', value: resolvedContact.hours, iconName: 'clock' }
      : null,
  ].filter(Boolean);
  const email = displayContactEmail();
  const footerBlurb = buildFooterBlurb(pageHtml);
  return `
<footer class="footer">
    <div class="container footer-grid">
        <div class="footer-brand">
          ${ui.kicker({ label: brandMetaLabel(), tone: 'muted' })}
          <div class="brand">${esc(businessName)}</div>
          ${footerBlurb ? `<p>${esc(footerBlurb)}</p>` : ''}
        </div>
        <nav class="footer-links" aria-label="Footer navigation">
            <span class="footer-label">Explore</span>
            ${links}
        </nav>
        <div class="footer-contact">
          <span class="footer-label">Find us</span>
          ${ui.infoGrid({ entries: contactEntries })}
        </div>
    </div>
    <div class="container footer-bottom">
      <small>&copy; ${new Date().getFullYear()} ${esc(businessName)}</small>
      ${email ? `<small><a href="mailto:${esc(email)}">${esc(email)}</a></small>` : ''}
    </div>
</footer>`;
}

function buildTaqueriaMenuList(allItems) {
  const organized = getOrganizedMenu();
  const menuSize = organized.size || classifyMenuSize(allItems.length);
  const categories = organized.categories.map((s) => [s.category, s.items]);
  if (!categories.length) return '';

  const nav = menuSize === 'large' ? buildCategoryNav(categories) : '';
  const sizeHint =
    menuSize === 'large'
      ? '<p class="menu-size-hint">Browse by category — large menu organized for quick ordering.</p>'
      : menuSize === 'medium'
        ? '<p class="menu-size-hint">Full menu by category — tap any item to customize and add to cart.</p>'
        : '<p class="menu-size-hint">Tap any item for details, or add straight to your cart.</p>';

  return `
<section class="section menu-side-block menu-side-block--taqueria menu-size-${menuSize}">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Order Online',
      title: siteConfig.menu_label || 'Tacos & Plates',
      lede: sizeHint.replace(/<[^>]+>/g, ''),
      align: sectionHeadAlign('side-menu'),
    })}
    ${nav}
    ${withPrintedPages(
      categories.map(
        ([cat, items]) => `
    <div class="side-menu-category" id="menu-cat-${esc(slugifyName(cat))}">
      ${buildCategorySectionHeader(cat, items)}
      <div class="side-menu-list${menuSize === 'large' ? ' side-menu-list--compact' : ''}">
        ${items.map((item) => buildSideMenuItem(item)).join('')}
      </div>
    </div>`,
      ),
    )}
  </div>
</section>`;
}

function buildMenuBoardGallery(boards) {
  const imgs = boards
    .map((url, i) =>
      ui.figureFrame({
        image: url,
        alt: `${businessName} menu page ${i + 1}`,
        caption: `Menu page ${String(i + 1).padStart(2, '0')}`,
        ratio: '3/4',
      }),
    )
    .join('');
  return `
<section class="section menu-board-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'Menu',
      title: `${businessName} Menu`,
      lede: `The full ${businessName} menu — every page with items, prices, and daily specials.`,
      align: sectionHeadAlign('menu-boards'),
    })}
    <div class="menu-board-grid">${imgs}</div>
    <p class="menu-board-note">${ui.button({
      label: 'Call to Order',
      href: 'contact.html',
      variant: 'solid',
      iconName: 'arrow',
    })}</p>
  </div>
</section>`;
}

function buildMenuIntroBlock() {
  const plan = ensureContentPlan();
  const menuIntro = fisheryLocked
    ? 'Lunch baskets, fish dinners, sides, and drinks — fried fresh when you order.'
    : sanitizeCopy(brandIntel.menu_intro) || plan.menuIntro;
  const menuTagline = sanitizeCopy(brandIntel.menu_tagline) || plan.menuTagline;
  // Appetite appeal at the top of the menu, using a photo no other slot took.
  const headerPhoto =
    upgradeImageQuality(imagePlan?.getMenuHeaderImage?.() || '') || '';
  const menuHeaderVisual = headerPhoto
    ? `<div class="container menu-intro-visual"><img src="${esc(headerPhoto)}" alt="${esc(businessName)} menu" loading="lazy" decoding="async"${IMG_FALLBACK}></div>`
    : '';
  return `
<section class="menu-intro menu-intro--${esc(siteConfig.layout)}">
  <div class="container menu-intro-inner">
    ${ui.kicker({ label: 'The Menu', extraClass: 'eyebrow' })}
    <h1>${esc(businessName)}</h1>
    ${menuIntro ? `<p class="menu-intro-lede">${esc(menuIntro)}</p>` : ''}
    ${ui.rule({ label: menuTagline })}
  </div>
  ${menuHeaderVisual}
</section>`;
}

function buildMagazineMenu(allItems) {
  const byCategory = {};
  for (const item of allItems) {
    const cat = item.category || 'Mains';
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(item);
  }
  const sorted = sortCategoryEntries(
    byCategory,
    siteConfig.subtype,
    siteConfig.menuCategoryOrder,
  );
  return `
<section class="section menu-magazine-block">
  <div class="container">
    ${withPrintedPages(
      sorted.map(([cat, items]) => {
        const lead = categoryLeadDescription(cat);
        const board = resolveMenuCategoryImage(cat)
          ? ''
          : resolveMenuCategoryBoard(cat);
        return `
    <div class="menu-magazine-category" id="menu-cat-${esc(slugifyName(cat))}">
      <h2 class="menu-magazine-cat-title">${esc(cat)}</h2>
      ${lead ? `<p class="menu-magazine-cat-lead">${esc(lead)}</p>` : ''}
      ${buildCategoryBoardFigure(cat, board)}
      <div class="menu-magazine-list">
        ${items
          .map((item) =>
            ui.listRow({
              name: item.name,
              desc: itemListDescription(item),
              price: formatPrice(item.price).replace(/^\$/, '') || undefined,
              extraClass: 'menu-magazine-item menu-item-trigger',
              rawAttrs: menuItemDataAttrs(item),
              role: 'button',
              tabindex: '0',
              trailing: formatPrice(item.price)
                ? ui.button({
                    label: 'Add to Cart',
                    variant: 'quiet',
                    size: 'sm',
                    extraClass: 'menu-magazine-add',
                    'data-action': 'add-cart',
                  })
                : '',
            }),
          )
          .join('')}
      </div>
    </div>`;
      }),
    )}
  </div>
</section>`;
}

function buildCompactMenu(allItems) {
  const organized = getOrganizedMenu();
  const categories = organized.categories.map((s) => [s.category, s.items]);
  return `
<section class="section menu-compact-block">
  <div class="container">
    ${withPrintedPages(
      categories.map(([cat, items]) => {
        const lead = categoryLeadDescription(cat);
        return `
    <div class="menu-compact-category">
      <h3 class="menu-compact-cat">${esc(cat)}</h3>
      ${lead ? `<p class="menu-compact-cat-lead">${esc(lead)}</p>` : ''}
      <div class="menu-compact-list">
        ${items
          .map((item) =>
            ui.listRow({
              name: item.name,
              price: formatPrice(item.price).replace(/^\$/, '') || undefined,
              extraClass: 'menu-compact-item menu-item-trigger',
              rawAttrs: menuItemDataAttrs(item),
              role: 'button',
              tabindex: '0',
              trailing: formatPrice(item.price)
                ? ui.button({
                    label: 'Add',
                    variant: 'quiet',
                    size: 'sm',
                    extraClass: 'menu-compact-add',
                    'data-action': 'add-cart',
                  })
                : '',
            }),
          )
          .join('')}
      </div>
    </div>`;
      }),
    )}
  </div>
</section>`;
}

function buildMenuCardsPath(allItems) {
  const featured = pickFeatured(allItems, 4);
  const featuredNames = new Set(featured.map((i) => i.name));
  const mainPool = allItems.filter((i) => !featuredNames.has(i.name));
  const plan = ensureContentPlan();
  const picksTitle = plan.featuredHeadingFor(featured);

  const featuredHtml = featured.length
    ? `
<section class="section menu-featured-block">
  <div class="container">
    ${ui.sectionHeader({
      kicker: 'From the Kitchen',
      title: picksTitle,
      align: sectionHeadAlign('menu-featured'),
    })}
    <div class="menu-card-grid menu-card-grid--featured">
      ${featured.map((item) => buildMenuCard(item)).join('')}
    </div>
  </div>
</section>`
    : '';

  const sideByCategory = {};
  const withoutImage = mainPool.filter((i) => !itemHasImage(i));
  const imagedMain = {};
  for (const item of mainPool.filter(itemHasImage)) {
    const cat = item.category || 'Mains';
    if (!imagedMain[cat]) imagedMain[cat] = [];
    imagedMain[cat].push(item);
  }
  // Prefer imaged items in the card grid; text-only items go to the side list.
  // If nothing has images, put everything in the card grid.
  const cardSource = Object.keys(imagedMain).length
    ? imagedMain
    : groupByCategory(mainPool);
  const sortedMain = sortCategoryEntries(
    cardSource,
    siteConfig.subtype,
    siteConfig.menuCategoryOrder,
  );

  const mainHtml = sortedMain.length
    ? `
<section class="section menu-main-block">
  <div class="container">
    ${withPrintedPages(
      sortedMain.map(([cat, items]) => {
        const lead = categoryLeadDescription(cat);
        const board = resolveMenuCategoryImage(cat)
          ? ''
          : resolveMenuCategoryBoard(cat);
        return `
        <div class="menu-section">
          <div class="menu-section-head"><h3>${esc(cat)}</h3>${lead ? `<p class="menu-section-lead">${esc(lead)}</p>` : ''}</div>
          ${buildCategoryBoardFigure(cat, board)}
          <div class="menu-card-grid">
            ${items.map((item) => buildMenuCard(item, { teaser: itemListDescription(item) })).join('')}
          </div>
        </div>`;
      }),
    )}
  </div>
</section>`
    : '';

  for (const item of withoutImage) {
    // Only use the side list when the card grid already shows imaged dishes.
    if (!Object.keys(imagedMain).length) continue;
    const cat = item.category || 'Mains';
    if (!sideByCategory[cat]) sideByCategory[cat] = [];
    sideByCategory[cat].push(item);
  }
  const sortedSide = sortCategoryEntries(
    sideByCategory,
    siteConfig.subtype,
    siteConfig.menuCategoryOrder,
  );

  const sideHtml = sortedSide.length
    ? `
<section class="section menu-side-block">
  <div class="container">
    ${sortedSide
      .map(([cat, items]) => {
        const lead = categoryLeadDescription(cat);
        return `
        <div class="side-menu-category">
          <h3 class="side-menu-category-title">${esc(cat)}</h3>
          ${lead ? `<p class="side-menu-category-lead">${esc(lead)}</p>` : ''}
          <div class="side-menu-list">
            ${items.map((item) => buildSideMenuItem(item)).join('')}
          </div>
        </div>`;
      })
      .join('')}
  </div>
</section>`
    : '';

  return featuredHtml + mainHtml + sideHtml;
}

function buildMenuContent() {
  const sections = validMenuSections();
  const allItems = flattenMenuItems();
  const boards = menuBoardImages();
  const confidence = getOrganizedMenu().confidence?.level || 'none';
  const weakMenu =
    !sections.length || (confidence === 'none' && allItems.length < 4);

  // Photographed menu boards beat a call-to-order shell or a scrape of add-ons only.
  if (boards.length && weakMenu) {
    return buildMenuIntroBlock() + buildMenuBoardGallery(boards);
  }
  if (!sections.length || (confidence === 'none' && allItems.length < 4)) {
    return `
<section class="section">
  <div class="container">
    ${ui.ctaBanner({
      kicker: 'Menu',
      title: `${businessName} Menu`,
      body: `We're building our online menu now. Call us to place your order — our team can walk you through today's specials.`,
      actions: resolvedContact.phone
        ? ui.button({
            label: `Call ${resolvedContact.phone}`,
            href: `tel:${resolvedContact.phone.replace(/\D/g, '')}`,
            variant: 'solid',
            size: 'lg',
            iconName: 'phone',
          })
        : ui.button({
            label: 'Contact Us',
            href: 'contact.html',
            variant: 'solid',
            size: 'lg',
            iconName: 'arrow',
          }),
    })}
  </div>
</section>`;
  }

  // Printed pages are dealt out by boardAllocation() — the menu's share is
  // spaced between the categories below, so nothing accumulates here.
  const head = buildMenuIntroBlock();

  switch (siteConfig.menuMode) {
    case 'side-list':
      return head + buildTaqueriaMenuList(allItems);
    case 'magazine':
      return head + buildMagazineMenu(allItems);
    case 'compact':
      return head + buildCompactMenu(allItems);
    case 'board-gallery':
      // The gallery already shows every board; appending the reference block
      // rendered the same photos a second time.
      return boards.length
        ? buildMenuIntroBlock() + buildMenuBoardGallery(boards)
        : head + buildCompactMenu(allItems);
    case 'category-showcase':
      return head + buildCategoryShowcaseMenu(allItems);
    case 'category-rail':
      return head + buildCategoryRailMenu(allItems);
    case 'cards':
    default:
      return head + buildMenuCardsPath(allItems);
  }
}

function assemblePage(page) {
  let html = baseTemplate;

  function checkoutModeFor(url) {
    if (isRestaurantCheckoutUrl(url)) return 'stripe';
    if (formspreeHash || displayContactEmail()) return 'inquiry';
    return 'unavailable';
  }

  const components = {
    '{{NAV}}': buildDynamicNav(page.id),
    // The footer needs to see the page body so it does not echo copy that is
    // already visible above it.
    '{{FOOTER}}': buildDynamicFooter(page.content),
    '{{CONTENT}}': page.content,
  };

  Object.entries(components).forEach(([token, content]) => {
    html = html.split(token).join(content);
  });

  const substitutions = {
    '{{BUSINESS_NAME}}': esc(businessName),
    '{{USP}}': esc(usp),
    '{{NICHE_LABEL}}': esc(niche.label),
    '{{NAV_SERVICES}}': esc(niche.section_titles.services),
    '{{HERO_PRIMARY_CTA}}': esc(siteConfig.hero.primary_cta),
    '{{STRIPE_CHECKOUT_URL}}': esc(stripeCheckoutUrl),
    '{{CHECKOUT_MODE}}': checkoutModeFor(stripeCheckoutUrl),
    '{{CHECKOUT_LABEL}}':
      checkoutModeFor(stripeCheckoutUrl) === 'stripe'
        ? 'Continue to Secure Checkout'
        : checkoutModeFor(stripeCheckoutUrl) === 'inquiry'
          ? 'Send Order Request'
          : 'Online ordering unavailable',
    '{{LOCATIONS_JSON}}': esc(JSON.stringify(venueLocationRecords())),
    '{{TAX_MODE}}': taxPolicy.mode,
    '{{TAX_RATE}}': taxPolicy.rate ? String(taxPolicy.rate) : '',
    '{{TAX_NOTE}}': esc(taxPolicy.note),
    '{{CONTACT_EMAIL}}': esc(displayContactEmail() || contactEmail || ''),
    '{{FONT_URL}}': siteConfig.fonts.google_url,
    '{{FONT_HEADING}}': siteConfig.fonts.heading,
    '{{FONT_BODY}}': siteConfig.fonts.body,
    '{{PRIMARY_COLOR}}': palette.primary,
    '{{ACCENT_COLOR}}': palette.accent,
    '{{BG_COLOR}}': palette.bg,
    '{{SURFACE_COLOR}}': palette.surface,
    '{{TEXT_COLOR}}': palette.text,
    '{{MUTED_COLOR}}': palette.muted,
    '{{LINE_COLOR}}': palette.line,
    '{{YEAR}}': new Date().getFullYear(),
    '{{PAGE_TITLE}}': page.title,
    '{{PAGE_DESCRIPTION}}': page.description,
    '{{PAGE_ID}}': page.id,
    '{{LAYOUT_ID}}': siteConfig.layout || 'classic',
    '{{LAYOUT_VARIANT}}': siteConfig.layoutVariant || 'a',
    '{{THEME_TONE}}': paletteTone,
    '{{MAX_WIDTH}}': siteConfig.tokens?.maxw || '1180px',
    '{{RADIUS}}': siteConfig.tokens?.radius || '14px',
    '{{DENSITY}}': siteConfig.tokens?.density || 'balanced',
    '{{TYPE_PERSONA}}': siteConfig.typePersona || DEFAULT_PERSONA,
    '{{NAV_STYLE}}': siteConfig.navStyle || 'rail',
    '{{INTERACTION_STYLE}}': siteConfig.interactionStyle || DEFAULT_INTERACTION,
    '{{DESIGN_TOKENS}}': buildTokenDeclarations({
      palette,
      fonts: siteConfig.fonts,
      tokens: siteConfig.tokens || {},
      persona: siteConfig.typePersona,
      tone: paletteTone,
      interaction: siteConfig.interactionStyle,
    }),
    '{{COMPOSITION_RECIPE}}': siteConfig.compositionRecipe || 'default',
    '{{NAV_HOME_CLASS}}': page.id === 'index' ? 'active' : '',
    '{{NAV_MENU_CLASS}}': page.id === 'menu' ? 'active' : '',
    '{{NAV_ABOUT_CLASS}}': page.id === 'about' ? 'active' : '',
    '{{NAV_CONTACT_CLASS}}': page.id === 'contact' ? 'active' : '',
  };

  Object.entries(substitutions).forEach(([token, value]) => {
    html = html.split(token).join(value);
  });

  // Fishery phone-landing: never ship a working cart.
  if (fisheryLocked) {
    const drawerStart = html.indexOf('<div id="cart-drawer"');
    const cartScript = html.search(/<script[^>]*\bsrc=["']cart\.js["'][^>]*><\/script>/i);
    if (drawerStart !== -1 && cartScript !== -1) {
      html =
        html.slice(0, drawerStart) +
        html.slice(cartScript).replace(/<script[^>]*\bsrc=["']cart\.js["'][^>]*><\/script>\s*/i, '');
    } else {
      html = html.replace(/<script[^>]*\bsrc=["']cart\.js["'][^>]*><\/script>\s*/gi, '');
    }
    html = html.replace(
      /data-action="(?:toggle-cart|add-cart|close-cart)"/gi,
      'data-action="noop"',
    );
  }

  return html;
}

async function maybeProbeTax() {
  const provider = String(process.env.TAX_PROBE_PROVIDER || 'stub')
    .trim()
    .toLowerCase();
  if (!provider || provider === 'stub') return taxPolicy;
  if (
    brandData.tax &&
    (brandData.tax.rate || brandData.tax.mode === 'inclusive')
  ) {
    return resolveTaxPolicy(brandData);
  }
  const menuItems = [];
  for (const section of brandData.menu ||
    brandData.brand_entities?.menu ||
    []) {
    for (const item of section.items || []) menuItems.push(item);
  }
  const host =
    brandData.extraction?.content_source_host ||
    brandData.requested_domain ||
    '';
  const targetUrl = host
    ? `https://${String(host).replace(/^https?:\/\//, '')}/Menu`
    : '';
  console.log(`[tax-probe] provider=${provider} items=${menuItems.length}`);
  const result = await probeVenueTax({
    brand: brandData,
    menuItems,
    targetUrl,
    provider,
  });
  if (result && (result.rate || result.mode === 'inclusive')) {
    brandData.tax = {
      mode: result.mode,
      rate: result.rate,
      note: result.note,
      evidence: result.evidence,
      source: result.source,
    };
    console.log(
      `[tax-probe] ${result.mode}${result.rate ? ` @ ${(result.rate * 100).toFixed(2)}%` : ''}`,
    );
  } else {
    console.log(
      `[tax-probe] no usable rate (${result?.detail?.status || 'empty'})`,
    );
  }
  return resolveTaxPolicy(brandData);
}

async function writeSite() {
  console.log('[tablr-progress] 68 Designing your new site');
  taxPolicy = await maybeProbeTax();
  console.log('[tablr-progress] 72 Assembling pages');

  const distDir = path.join(ROOT, 'dist');
  if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });

  // Assemble every page first, then strip cross-page repetition in one pass so
  // the guarantee does not depend on each individual builder remembering to ask.
  const assembled = pages.map((page) => ({
    id: page.id,
    html: assemblePage(page),
  }));
  const deduped = dedupeAcrossPages(assembled);
  console.log('[tablr-progress] 80 Writing pages');
  deduped.pages.forEach(({ id, html }) => {
    fs.writeFileSync(path.join(distDir, `${id}.html`), html);
  });
  if (deduped.removals.length) {
    console.log(`[copy] removed ${deduped.removals.length} repeated block(s):`);
    deduped.removals.forEach((r) => console.log(`  • ${r.page}: "${r.text}"`));
  }

  const cssSrc = path.join(ENGINE_ROOT, 'templates', 'master-site', 'site.css');
  const componentsCssSrc = path.join(
    ENGINE_ROOT,
    'templates',
    'master-site',
    'components.css',
  );
  const cartJsSrc = path.join(
    ENGINE_ROOT,
    'templates',
    'master-site',
    'cart.js',
  );
  // The component layer is appended so it can retune the base sheet onto the
  // per-venue token surface; order matters and must not be reversed.
  fs.writeFileSync(
    path.join(distDir, 'styles.css'),
    `${fs.readFileSync(cssSrc, 'utf8')}\n\n${fs.readFileSync(componentsCssSrc, 'utf8')}`,
  );
  if (fisheryLocked) {
    // Hard no-cart for Fishery — do not ship a working cart.js.
    fs.writeFileSync(
      path.join(distDir, 'cart.js'),
      '/* cart disabled for The Grand Rapids Fishery phone-landing */\n',
    );
  } else {
    fs.copyFileSync(cartJsSrc, path.join(distDir, 'cart.js'));
  }
  fs.writeFileSync(
    path.join(distDir, 'locations.json'),
    JSON.stringify({ locations: venueLocationRecords() }, null, 2),
  );

  const manifest = {
    timestamp: new Date().toISOString(),
    engine_version: '4.0.0',
    niche: nicheKey,
    niche_label: niche.label,
    business_name: businessName,
    contact: contactEmail,
    palette,
    fonts: siteConfig.fonts,
    brand_subtype: siteConfig.subtype,
    layout: siteConfig.layout,
    layout_variant: siteConfig.layoutVariant,
    type_persona: siteConfig.typePersona,
    nav_style: siteConfig.navStyle,
    interaction_style: siteConfig.interactionStyle,
    composition_recipe: siteConfig.compositionRecipe,
    home_sections: siteConfig.homeSections,
    hero_style: siteConfig.heroStyle,
    menu_mode: siteConfig.menuMode,
    landing_mode: siteConfig.landingMode || null,
    page_plan: (siteConfig.pagePlan || []).map((p) => p.id),
    catering_tier: (siteConfig.siteProfile || {}).cateringTier || 'none',
    menu_image_coverage: (siteConfig.siteProfile || {}).menuImageCoverage || 0,
    menu_size: getOrganizedMenu().size,
    menu_items: getOrganizedMenu().itemCount,
    menu_categories: getOrganizedMenu().categoryCount,
    menu_confidence: getOrganizedMenu().confidence?.level || 'none',
    beverage_led: Boolean(getOrganizedMenu().confidence?.beverageLed),
    tax: {
      mode: taxPolicy.mode,
      rate: taxPolicy.rate,
      source: taxPolicy.source,
    },
    artifacts: pages
      .map((p) => `${p.id}.html`)
      .concat(['styles.css', 'cart.js', 'menu-verification.json']),
  };
  fs.writeFileSync(
    path.join(distDir, 'build-manifest.json'),
    JSON.stringify(manifest, null, 2),
  );

  console.log(
    `[✓] Multi-page ${niche.label} site assembled in /dist (niche=${nicheKey}, pages=${pages.length})`,
  );
  console.log('[tablr-progress] 84 Polishing the details');

  // Gemini + deterministic pre-ship review of the written HTML/CSS. Fixes the
  // class of issues that only show up in the final markup (empty frames, leftover
  // accents, duplicated specialty rails) before the quality gate runs.
  try {
    const { execFile: execFileCb } = require('child_process');
    await new Promise((resolve) => {
      const reviewChild = execFileCb(
        process.execPath,
        [path.join(__dirname, 'output-reviewer.js')],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
            GOOGLE_API_KEY: process.env.GOOGLE_API_KEY || '',
            GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
          },
          encoding: 'utf8',
          timeout: 45000,
          maxBuffer: 5 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
          if (err && err.killed) {
            console.warn('[output-reviewer] Timed out after 45s — skipping');
          } else if (err) {
            console.warn(
              '[output-reviewer] Reported remaining issues — quality gate will enforce',
            );
          }
          if (/Gemini NOT RUN/.test(stdout || '')) {
            console.warn(
              '[output-reviewer] Model review unavailable — this build had static checks only',
            );
          }
          resolve();
        },
      );
      reviewChild.on('error', () => resolve());
    });
  } catch (err) {
    console.warn(`[output-reviewer] Skipped: ${err.message}`);
  }

  // Guest-experience polish probe (shared PROBE_GEMINI_API_KEY with tax lane).
  // Strips security/boilerplate chrome and optionally asks Gemini for safe copy ops.
  try {
    const uxProvider = String(process.env.UX_PROBE_PROVIDER || 'stub')
      .trim()
      .toLowerCase();
    console.log(`[ux-probe] provider=${uxProvider}`);
    const ux = await probeUxExperience({
      root: ROOT,
      distDir,
      provider: uxProvider,
    });
    if (ux.fixes?.length) {
      console.log(`[ux-probe] applied ${ux.fixes.length} polish fix(es)`);
      ux.fixes.slice(0, 8).forEach((f) => console.log(`  • ${f}`));
    } else {
      console.log(
        `[ux-probe] no polish needed (${ux.gemini?.status || ux.status})`,
      );
    }
  } catch (err) {
    console.warn(`[ux-probe] Skipped: ${err.message}`);
  }

  // Produce an inspectable source-vs-output reconciliation artifact immediately.
  // The quality gate runs the verifier again after polish so delivery is judged
  // against the final bytes, not this preliminary snapshot.
  try {
    const { verifyJob } = require('./menu-verifier');
    const menuVerification = verifyJob(ROOT);
    console.log(
      `[menu-verifier] ${menuVerification.summary.matched_items}/${menuVerification.summary.expected_items} source items reconciled — ${menuVerification.passed ? 'PASS' : 'FAIL'}`,
    );
  } catch (err) {
    console.warn(`[menu-verifier] Could not write report: ${err.message}`);
  }
}

writeSite().catch((err) => {
  console.error(`[generate] Failed: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
