#!/usr/bin/env node
/**
 * Unit fixtures for adaptive restaurant experience.
 * Run: node scripts/test-adaptive-restaurant.js
 */
'use strict';

const assert = require('assert');
const {
  createImagePlacementPlan,
  categoryKeyFromUrl,
  resolveCategoryKeyFromItem,
} = require('./image-placements');
const { pickMenuSurface, planPages, SECTION_ELIGIBILITY, composeHome } = require('./layout-resolver');
const { resolveCategoryKey } = require('./category-food-images');
const {
  isNonDishRow,
  isDescriptionAsName,
  parsePriceTokens,
  priceValue,
  normalizeMenuItems,
  organizeMenuSections,
} = require('./menu-organizer');
const { formatPrice, cartPriceValue } = require('./price-format');
const { resolvePalette, isUsableAccent } = require('./palette-engine');
const { resolveTaxPolicy } = require('./tax-policy');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('Adaptive restaurant fixtures\n');

check('categoryKeyFromUrl maps menu-tacos.webp', () => {
  assert.strictEqual(categoryKeyFromUrl('https://x.com/images/menu-tacos.webp'), 'tacos');
  assert.strictEqual(categoryKeyFromUrl('https://x.com/images/menu-burrito.webp'), 'burritos');
});

check('resolveCategoryKey distinguishes dishes', () => {
  assert.strictEqual(resolveCategoryKey({ category: 'Tacos', name: 'Al Pastor' }), 'tacos');
  assert.strictEqual(resolveCategoryKey({ category: 'Drinks', name: 'Horchata' }), 'drinks');
  assert.strictEqual(resolveCategoryKey({ category: 'Tortas', name: 'Torta de Pollo' }), 'tortas');
  assert.strictEqual(resolveCategoryKey({ category: 'Starters', name: 'Chips & House Salsa' }), 'starters');
  assert.notStrictEqual(
    resolveCategoryKey({ category: 'Tortas', name: 'Torta de Pollo' }),
    resolveCategoryKey({ category: 'Starters', name: 'Chips & House Salsa' }),
  );
});

check('image plan keeps category art off dish cards', () => {
  const plan = createImagePlacementPlan({
    allSourceImages: [
      'https://example.com/images/menu-tacos.webp',
      'https://example.com/images/storefront.jpg',
    ],
    imageMeta: {
      'https://example.com/images/menu-tacos.webp': { caption: 'Tacos' },
      'https://example.com/images/storefront.jpg': { exterior: true, caption: 'storefront' },
    },
    categoryImages: { Tacos: 'https://example.com/images/menu-tacos.webp' },
    menuItems: [
      { name: 'Al Pastor', category: 'Tacos', price: '3.50' },
      { name: 'Carnitas', category: 'Tacos', price: '3.50' },
    ],
    subtype: 'mexican',
    helpers: {
      isMenuBoardImage: () => false,
      isLogoUrl: () => false,
      isVenueImageUrl: (u) => /storefront/i.test(u),
      isProductUrl: () => false,
      normalizeShopifyImageUrl: (u) => u,
      secureAssetUrl: (u) => u,
      slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
      imageMatchesItem: () => false,
      scoreImageUrl: () => 1,
    },
  });
  const img = plan.getMenuItemImage({ name: 'Al Pastor', category: 'Tacos' });
  assert.strictEqual(img, '');
  assert.strictEqual(plan.getMenuCategoryImage('Tacos'), 'https://example.com/images/menu-tacos.webp');
  assert.strictEqual(plan.getMenuItemProvenance({ name: 'Al Pastor', category: 'Tacos' }), '');
});

check('image plan rejects filename-only category claims', () => {
  const url = 'https://example.com/images/menu-tacos.webp';
  const plan = createImagePlacementPlan({
    allSourceImages: [url],
    categoryImages: { Tacos: url },
    menuItems: [{ name: 'Al Pastor', category: 'Tacos' }],
    helpers: {
      isMenuBoardImage: () => false,
      isLogoUrl: () => false,
      isVenueImageUrl: () => false,
      isProductUrl: () => false,
      normalizeShopifyImageUrl: (u) => u,
      secureAssetUrl: (u) => u,
      slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
      imageMatchesItem: () => false,
      scoreImageUrl: () => 1,
    },
  });
  assert.strictEqual(plan.getMenuCategoryImage('Tacos'), '');
});

check('image plan rejects one exact photo across unrelated dishes', () => {
  const shared = 'https://example.com/products/barbacoa-burrito.webp';
  const helpers = {
    isMenuBoardImage: () => false,
    isLogoUrl: () => false,
    isVenueImageUrl: () => false,
    isProductUrl: () => true,
    normalizeShopifyImageUrl: (u) => u,
    secureAssetUrl: (u) => u,
    slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
    imageMatchesItem: (url, item) => url.includes(String(item.name || '').toLowerCase().replace(/\s+/g, '-')),
    scoreImageUrl: () => 1,
  };
  const plan = createImagePlacementPlan({
    allSourceImages: [shared],
    menuItems: [
      { name: 'Barbacoa Burrito', category: 'Burritos', image: shared },
      { name: 'Soft Drink', category: 'Drinks', image: shared },
    ],
    helpers,
  });
  assert.strictEqual(plan.getMenuItemImage({ name: 'Barbacoa Burrito', category: 'Burritos' }), shared);
  assert.strictEqual(plan.getMenuItemImage({ name: 'Soft Drink', category: 'Drinks' }), '');
});

check('image plan rejects protein-only vessel cross-sharing', () => {
  const shared = 'https://example.com/products/pollo-quesadilla.webp';
  const helpers = {
    isMenuBoardImage: () => false,
    isLogoUrl: () => false,
    isVenueImageUrl: () => false,
    isProductUrl: () => true,
    normalizeShopifyImageUrl: (u) => u,
    secureAssetUrl: (u) => u,
    slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
    imageMatchesItem: () => true,
    scoreImageUrl: () => 1,
  };
  const plan = createImagePlacementPlan({
    allSourceImages: [shared],
    menuItems: [
      { name: 'Quesadilla de Pollo', category: 'Quesadillas', image: shared },
      { name: 'Torta de Pollo', category: 'Tortas', image: shared },
    ],
    helpers,
  });
  assert.strictEqual(plan.getMenuItemImage({ name: 'Quesadilla de Pollo', category: 'Quesadillas' }), shared);
  assert.strictEqual(plan.getMenuItemImage({ name: 'Torta de Pollo', category: 'Tortas' }), '');
});

check('storefront shipping banners are not menu items', () => {
  assert.strictEqual(
    isNonDishRow('Congratulations! Your order qualifies for free shipping Spend'),
    true,
  );
});

check('pickMenuSurface never returns board-gallery without boards', () => {
  const mode = pickMenuSurface(
    { menuMode: 'board-gallery' },
    { menuItemCount: 20, hasStructuredMenu: true, hasMenuBoards: false, hasProductPhotos: true },
    3,
  );
  assert.notStrictEqual(mode, 'board-gallery');
});

check('pickMenuSurface breakfast listings avoid clone card grids', () => {
  const modes = new Set();
  for (let seed = 0; seed < 12; seed += 1) {
    modes.add(
      pickMenuSurface(
        { menuMode: 'cards' },
        {
          menuItemCount: 14,
          hasStructuredMenu: true,
          hasProductPhotos: false,
          breakfastLed: true,
          categories: ['Breakfast', 'Omelettes', 'Breads'],
        },
        seed,
      ),
    );
  }
  assert.ok(modes.has('magazine') || modes.has('side-list') || modes.has('compact'), [...modes].join(','));
  assert.ok(modes.size >= 2, `expected multiple surfaces, got ${[...modes].join(',')}`);
});

check('pickMenuSurface prefers visual modes for photo-rich mid menus', () => {
  const mode = pickMenuSurface(
    { menuMode: 'side-list' },
    {
      menuItemCount: 18,
      hasStructuredMenu: true,
      hasProductPhotos: true,
      menuImageCoverage: 0.5,
      categories: ['Tacos', 'Burritos', 'Drinks'],
    },
    1,
  );
  assert.ok(['cards', 'category-showcase', 'category-rail', 'side-list', 'compact'].includes(mode), mode);
});

check('planPages emits catering only for page tier', () => {
  const withPage = planPages({ cateringTier: 'page' }).map((p) => p.id);
  const withSection = planPages({ cateringTier: 'section' }).map((p) => p.id);
  const none = planPages({ cateringTier: 'none' }).map((p) => p.id);
  assert.ok(withPage.includes('catering'));
  assert.ok(!withSection.includes('catering'));
  assert.ok(!none.includes('catering'));
  assert.deepStrictEqual(
    none.filter((id) => ['index', 'menu', 'about', 'contact'].includes(id)).sort(),
    ['about', 'contact', 'index', 'menu'],
  );
});
check('planPages emits drinks when drink menu is rich', () => {
  const ids = planPages({
    hasDrinkMenu: true,
    drinkItemCount: 8,
    menuItemCount: 24,
  }).map((p) => p.id);
  assert.ok(ids.includes('drinks'));
  assert.ok(ids.indexOf('drinks') > ids.indexOf('menu'));
});
check('planPages skips drinks for thin menus', () => {
  const ids = planPages({
    hasDrinkMenu: true,
    drinkItemCount: 2,
    menuItemCount: 6,
  }).map((p) => p.id);
  assert.ok(!ids.includes('drinks'));
});

check('SECTION_ELIGIBILITY catering gated', () => {
  assert.strictEqual(SECTION_ELIGIBILITY.catering({ cateringTier: 'none' }), false);
  assert.strictEqual(SECTION_ELIGIBILITY.catering({ cateringTier: 'section' }), true);
  assert.strictEqual(SECTION_ELIGIBILITY.catering({ cateringTier: 'page' }), true);
});

check('a second storefront always earns a home section', () => {
  assert.strictEqual(SECTION_ELIGIBILITY.locations({ locationCount: 1 }), false);
  assert.strictEqual(SECTION_ELIGIBILITY.locations({ locationCount: 2 }), true);
  // Guaranteed rather than left to the seeded shuffle: how many places a
  // business has is a fact, not a styling choice.
  const plan = composeHome({
    layoutId: 'editorial',
    subtype: 'default',
    siteProfile: {
      locationCount: 3,
      hasContact: true,
      hasStructuredMenu: true,
      menuItemCount: 20,
      serviceCount: 3,
      featureableCategoryCount: 3,
    },
    businessName: 'Two Cities Coffee',
    seed: 7,
  });
  assert.ok(plan.sectionIds.includes('locations'), JSON.stringify(plan.sectionIds));
});

check('menu boards go to the section they photograph', () => {
  const plan = createImagePlacementPlan({
    allSourceImages: [
      'https://x.com/uploads/menu-tacos_orig.png',
      'https://x.com/uploads/board-two_orig.png',
    ],
    imageMeta: {
      'https://x.com/uploads/board-two_orig.png': { caption: 'Our drinks list' },
    },
    menuItems: [],
    helpers: {
      isMenuBoardImage: (u) => /_orig\./.test(u),
      isLogoUrl: () => false,
      isVenueImageUrl: () => false,
      isProductUrl: () => false,
      normalizeShopifyImageUrl: (u) => u,
      secureAssetUrl: (u) => u,
      slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
      imageMatchesItem: () => false,
      scoreImageUrl: () => 1,
    },
  });
  // Filename names the section; caption names the section.
  assert.strictEqual(plan.getBoardForCategory('Tacos'), 'https://x.com/uploads/menu-tacos_orig.png');
  assert.strictEqual(plan.getBoardForCategory('Drinks'), 'https://x.com/uploads/board-two_orig.png');
  // A section the boards say nothing about must not borrow one.
  assert.strictEqual(plan.getBoardForCategory('Desserts'), '');
  // Placed boards must not also appear in the leftover block.
  assert.deepStrictEqual(plan.getUnplacedBoards(), []);
});

check('boards with no section signal stay unplaced rather than guessing', () => {
  const boards = [
    'https://x.com/uploads/1_7_orig.png',
    'https://x.com/uploads/2_6_orig.png',
  ];
  const plan = createImagePlacementPlan({
    allSourceImages: boards,
    imageMeta: { [boards[0]]: { caption: '' }, [boards[1]]: { caption: '' } },
    menuItems: [],
    helpers: {
      isMenuBoardImage: (u) => /_orig\./.test(u),
      isLogoUrl: () => false,
      isVenueImageUrl: () => false,
      isProductUrl: () => false,
      normalizeShopifyImageUrl: (u) => u,
      secureAssetUrl: (u) => u,
      slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
      imageMatchesItem: () => false,
      scoreImageUrl: () => 1,
    },
  });
  // Opaque CMS filenames carry no evidence, so no section may claim them and
  // no label may be invented for them.
  assert.strictEqual(plan.getBoardForCategory('Tacos'), '');
  assert.strictEqual(plan.getBoardSection(boards[0]), '');
  assert.deepStrictEqual(plan.getUnplacedBoards(), boards);
});

check('gallery section needs three spare photos, not two', () => {
  assert.strictEqual(SECTION_ELIGIBILITY.gallery({ galleryPhotoCount: 2 }), false);
  assert.strictEqual(SECTION_ELIGIBILITY.gallery({ galleryPhotoCount: 3 }), true);
});

check('photos spread across contact, menu and gallery slots', () => {
  const imgs = [
    'https://checkle.com/p/plate-one.jpg',
    'https://checkle.com/p/plate-two.jpg',
    'https://checkle.com/p/plate-three.jpg',
    'https://checkle.com/p/plate-four.jpg',
    'https://checkle.com/p/plate-five.jpg',
    'https://example.com/images/storefront.jpg',
    'https://example.com/images/our-location-front.jpg',
  ];
  const plan = createImagePlacementPlan({
    allSourceImages: imgs,
    imageMeta: {
      'https://example.com/images/storefront.jpg': { exterior: true, caption: 'storefront' },
      'https://example.com/images/our-location-front.jpg': { exterior: true, caption: 'our location' },
    },
    menuItems: [],
    helpers: {
      isMenuBoardImage: () => false,
      isLogoUrl: () => false,
      isVenueImageUrl: (u) => /storefront|location/.test(u),
      isProductUrl: () => false,
      normalizeShopifyImageUrl: (u) => u,
      secureAssetUrl: (u) => u,
      slugifyName: (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
      imageMatchesItem: () => false,
      scoreImageUrl: () => 1,
    },
  });
  const slots = [
    plan.getHeroImage(),
    plan.getAboutImage(),
    plan.getHeroVisualImage(),
    plan.getContactImage(),
    plan.getMenuHeaderImage(),
  ].filter(Boolean);
  assert.strictEqual(slots.length, 5, `expected five filled slots, got ${slots.length}`);
  // No photo may appear in two places.
  assert.strictEqual(new Set(slots).size, slots.length);
  // Counting must not consume, or the gallery would come back empty.
  const available = plan.countGalleryCandidates();
  assert.strictEqual(plan.getGalleryImages(6).length, available);
  assert.strictEqual(plan.getGalleryImages(6).length, 0, 'gallery must not re-serve claimed photos');
});

check('a displayed price only ever contains numbers the source stated', () => {
  // Starting price only — ranges belong to modifiers / sizes in the cart.
  assert.strictEqual(formatPrice('3.50 / 6.00'), '$3.50'); // was $3.51
  assert.strictEqual(formatPrice('8-12'), '$8'); // was $812
  assert.strictEqual(formatPrice('2 for $5'), '$5'); // was $25
  assert.strictEqual(formatPrice('12.99 (sm) 16.99 (lg)'), '$12.99');
  assert.strictEqual(formatPrice('$3.50/$6.00'), '$3.50');
  // Plain prices and pass-throughs keep working.
  assert.strictEqual(formatPrice('4.79'), '$4.79');
  assert.strictEqual(formatPrice('$3.50'), '$3.50');
  assert.strictEqual(formatPrice('10'), '$10');
  assert.strictEqual(formatPrice('1.50 ea'), '$1.50');
  assert.strictEqual(formatPrice('.50'), '$0.50');
  // Nothing quotable means no price, not a zero.
  assert.strictEqual(formatPrice('Market Price'), '');
  assert.strictEqual(formatPrice('$0.00'), '');
  assert.strictEqual(formatPrice(''), '');
  assert.strictEqual(formatPrice(null), '');
});

check('the cart charges a price the page shows', () => {
  assert.strictEqual(cartPriceValue('3.50 / 6.00'), 3.5);
  assert.strictEqual(cartPriceValue('8-12'), 8);
  assert.strictEqual(cartPriceValue('2 for $5'), 5);
  assert.strictEqual(cartPriceValue('Market Price'), '');
  // The charged amount must be one of the amounts on the card.
  for (const raw of ['3.50 / 6.00', '8-12', '12.99 (sm) 16.99 (lg)', '4.79']) {
    assert.ok(parsePriceTokens(raw).includes(cartPriceValue(raw)), raw);
  }
});

check('price parsing never joins digits across a separator', () => {
  assert.deepStrictEqual(parsePriceTokens('3.50 / 6.00'), [3.5, 6]);
  assert.deepStrictEqual(parsePriceTokens('8-12'), [8, 12]);
  assert.strictEqual(priceValue('8-12'), 8);
  // A cheap side listed as a range must not be judged as an $812 item.
  assert.ok(priceValue('8-12') < 25);
});

check('accompaniment notes are descriptions, not $4.79 menu items', () => {
  // A taqueria scrape rendered all three of these as priced rows under Sides.
  assert.ok(isDescriptionAsName('Comes with beans'));
  assert.ok(isDescriptionAsName('Roast green served with beans only'));
  assert.ok(isDescriptionAsName('Roast red served with beans only'));
  assert.ok(isDescriptionAsName('Choice of two sides'));
  // Real dishes that merely mention a side stay on the menu.
  assert.ok(!isDescriptionAsName('Carne Asada Plate'));
  assert.ok(!isDescriptionAsName('Rice And Beans – Arroz Y Frijoles'));
  assert.ok(!isDescriptionAsName('Horchata (Large)'));
  const kept = normalizeMenuItems(
    [
      { name: 'Comes with beans', price: '4.79', category: 'Sides' },
      { name: 'Roast green served with beans only', price: '4.79', category: 'Sides' },
      { name: 'Beans – Frijoles', price: '2.49', category: 'Sides' },
    ],
    { subtype: 'mexican' },
  ).map((i) => i.name);
  assert.deepStrictEqual(kept, ['Beans – Frijoles']);
});

check('one dish never renders twice at two unexplained prices', () => {
  // The order code made these look like different dishes once it was stripped,
  // so the menu showed General Tso's Chicken at both $11.59 and $10.49.
  const rows = normalizeMenuItems(
    [
      { name: "C6. General Tso's Chicken", price: '11.59', category: 'Chicken' },
      { name: "General Tso's Chicken", price: '10.49', category: 'Chicken' },
      { name: "S 7. General Tso's Chicken", price: '12.99', category: 'Chicken' },
      { name: "General Tso's Tofu", price: '12.99', category: 'Vegetarian' },
    ],
    { subtype: 'default' },
  );
  const tso = rows.filter((r) => /Tso's Chicken/.test(r.name));
  assert.strictEqual(tso.length, 1, `expected one row, got ${tso.length}`);
  // One dish, one starting price (the lowest offered). No order code survives.
  assert.strictEqual(formatPrice(tso[0].price), '$10.49');
  assert.ok(!/^[A-Z]?\s?\d/.test(tso[0].name), tso[0].name);
  // A genuinely different dish is untouched.
  assert.ok(rows.some((r) => r.name === "General Tso's Tofu"));
});

check('order codes are stripped even when spaced', () => {
  const rows = normalizeMenuItems(
    [
      { name: 'S 7. Sesame Chicken', price: '12.99', category: 'Chicken' },
      { name: 'C6. Kung Pao Chicken', price: '11.59', category: 'Chicken' },
      { name: '12) Lo Mein', price: '9.99', category: 'Noodles' },
    ],
    { subtype: 'default' },
  );
  assert.deepStrictEqual(
    rows.map((r) => r.name).sort(),
    ['Kung Pao Chicken', 'Lo Mein', 'Sesame Chicken'],
  );
});

check('one side shelf, not "Sides" next to "Sides & Extras"', () => {
  const organized = organizeMenuSections(
    [
      {
        category: 'Sides',
        items: [
          { name: 'Rice And Beans', price: '2.49' },
          { name: 'Beans', price: '2.49' },
        ],
      },
      {
        category: 'Sides & Extras',
        items: [
          { name: 'Guacamole', price: '6.79' },
          { name: 'Sour Cream', price: '1.59' },
          { name: 'Cheese', price: '1.59' },
        ],
      },
      { category: 'Tacos', items: [{ name: 'Taco de Asada', price: '2.99' }] },
    ],
    { subtype: 'mexican' },
  );
  const sideSections = organized.categories.filter((c) => /^(?:sides?|extras?|sides?\s*(?:&|and)\s*extras?)$/i.test(c.category));
  assert.strictEqual(sideSections.length, 1, `expected one side section, got ${sideSections.map((s) => s.category).join(', ')}`);
  assert.strictEqual(sideSections[0].items.length, 5);
  // Tacos are untouched.
  assert.ok(organized.categories.some((c) => c.category === 'Tacos'));
});

check('toppings stay their own section, not folded into sides', () => {
  const organized = organizeMenuSections(
    [
      { category: 'Sides', items: [{ name: 'Garlic Knots', price: '4.00' }] },
      { category: 'Toppings', items: [{ name: 'Pepperoni', price: '2.00' }] },
      { category: 'Pizzas', items: [{ name: 'Margherita Pizza', price: '16.00' }] },
    ],
    { subtype: 'pizza' },
  );
  const labels = organized.categories.map((c) => c.category);
  assert.ok(labels.includes('Toppings'), labels.join(', '));
});

check('a framework blue does not repaint a dark venue cream', () => {
  // Tacos El Caporal: the ordering platform handed back Bootstrap's stock
  // palette, and rejecting it sent the whole theme to a light cantina mood.
  const p = resolvePalette({
    subtype: 'mexican',
    businessName: 'Tacos El Caporal',
    extracted: {
      bg: '#140D0A',
      surface: '#1E1410',
      primary: '#003d7f',
      accent: '#007bff',
      text: '#F7EFE6',
    },
    sourceColors: ['#007bff', '#dc3545', '#28a745', '#0044cc', '#ffc107'],
    usedGemini: false,
  });
  assert.strictEqual(p.tone, 'dark', `expected dark, got ${p.tone} (${p.bg})`);
  assert.strictEqual(p.bg, '#140D0A');
  // Neither the framework blue nor a colour derived from it survives.
  assert.ok(!/^#00?7bff$/i.test(p.accent), p.accent);
  assert.ok(isUsableAccent(p.accent), `accent must read as a brand colour: ${p.accent}`);
  assert.ok(!/blue/.test(p.mood_source));
});

check('a real brand colour still wins over a curated one', () => {
  const p = resolvePalette({
    subtype: 'coffee',
    businessName: 'Stovetop Coffee Roasters',
    extracted: { bg: '#140D0A', accent: '#ffc000', text: '#F7EFE6' },
    sourceColors: ['#ffc000', '#d02e2e', '#ffa278', '#fcd8c8', '#2d354f'],
  });
  assert.strictEqual(p.accent, '#ffc000');
  assert.strictEqual(p.mood_source, 'extracted');
});

check('a brand colour further down the list beats a curated accent', () => {
  const p = resolvePalette({
    subtype: 'bbq',
    businessName: 'Smoke House',
    // Headline colour is Wix chrome; the venue's real red sits behind it.
    extracted: { bg: '#141010', accent: '#116dff', text: '#F5EBE6' },
    sourceColors: ['#116dff', '#B5341F', '#E07A1F'],
  });
  assert.strictEqual(p.accent, '#B5341F');
});

check('a washed-out grey never becomes the accent', () => {
  const p = resolvePalette({
    subtype: 'default',
    businessName: '5 Knives Cafe',
    extracted: { bg: '#140D0A', accent: '#7a665e', text: '#F7EFE6' },
    sourceColors: ['#7a665e', '#6b6b6b', '#828282'],
  });
  assert.ok(isUsableAccent(p.accent), `dead accent slipped through: ${p.accent}`);
  assert.strictEqual(p.tone, 'dark');
});

check('a genuinely light venue keeps its light theme', () => {
  const p = resolvePalette({
    subtype: 'bakery',
    businessName: 'Nantucket Baking Company',
    extracted: { bg: '#FBF4E6', accent: '#0d6efd', text: '#2A1D10' },
    sourceColors: ['#0d6efd'],
  });
  assert.strictEqual(p.tone, 'light', 'a light base must not be forced dark');
  assert.strictEqual(p.bg, '#FBF4E6');
  assert.ok(isUsableAccent(p.accent));
});

check('white cream plus brown and gold becomes a light venue theme', () => {
  const p = resolvePalette({
    subtype: 'diner',
    businessName: "Agon's Restaurant",
    extracted: {},
    sourceColors: ['#F7F1E8', '#6B3E24', '#D4A017'],
    thirdParty: true,
  });
  assert.strictEqual(p.tone, 'light');
  assert.strictEqual(p.mood_source, 'venue-swatches');
  assert.ok(/^#f7f1e8$/i.test(p.bg), p.bg);
});

check('gemini palette on a listing site is kept', () => {
  const p = resolvePalette({
    subtype: 'diner',
    businessName: "Shelley's Kitchen",
    extracted: {
      bg: '#F6EFE4',
      surface: '#FFFFFF',
      primary: '#6B3A22',
      accent: '#C47A2B',
      text: '#241813',
      muted: '#7A5B49',
      line: '#E2D3BF',
    },
    sourceColors: [],
    thirdParty: true,
    usedGemini: true,
  });
  assert.strictEqual(p.mood_source, 'gemini-venue');
  assert.strictEqual(p.bg.toLowerCase(), '#f6efe4');
  assert.strictEqual(p.accent.toLowerCase(), '#c47a2b');
});

check('a listing-site diner without brand colors stays light brown/cream', () => {
  const p = resolvePalette({
    subtype: 'diner',
    businessName: "Agon's Restaurant",
    extracted: {},
    sourceColors: [],
    thirdParty: true,
  });
  assert.strictEqual(p.tone, 'light', `expected light diner theme, got ${p.tone} ${p.bg}`);
});

check('a stock framework palette yields no brand colour at all', () => {
  // Every colour the taqueria's ordering platform exposed is Bootstrap's stock
  // set, so taking the "next" one just swaps its blue for its danger red.
  const p = resolvePalette({
    subtype: 'mexican',
    businessName: 'Tacos El Caporal',
    extracted: { bg: '#140D0A', accent: '#007bff', text: '#F7EFE6' },
    sourceColors: ['#007bff', '#dc3545', '#28a745', '#0044cc', '#ffc107'],
  });
  assert.strictEqual(p.accent.toLowerCase() === '#dc3545', false, 'Bootstrap red is not a brand colour');
  for (const stock of ['#007bff', '#28a745', '#ffc107', '#0044cc']) {
    assert.notStrictEqual(p.accent.toLowerCase(), stock);
  }
  assert.strictEqual(p.mood_source, 'extracted-base');
});

check('a second shade of the rejected chrome is still chrome', () => {
  // Two Scotts: Wix blue was rejected, and the next colour was the same blue.
  const p = resolvePalette({
    subtype: 'bbq',
    businessName: 'Two Scotts Barbecue',
    extracted: { bg: '#140D0A', accent: '#116dff', text: '#F5EBE6' },
    sourceColors: ['#116dff', '#1a6aff', '#2b5672', '#800000', '#7200f3'],
  });
  assert.notStrictEqual(p.accent.toLowerCase(), '#1a6aff');
  assert.strictEqual(p.accent.toLowerCase(), '#800000');
});

check('venues of one cuisine still get different accents', () => {
  const base = { bg: '#140D0A', accent: '#007bff', text: '#F7EFE6' };
  const src = ['#007bff'];
  const a = resolvePalette({ subtype: 'mexican', businessName: 'Tacos El Caporal', extracted: base, sourceColors: src });
  const b = resolvePalette({ subtype: 'mexican', businessName: 'Taqueria San Jose', extracted: base, sourceColors: src });
  assert.notStrictEqual(a.accent, b.accent, 'themes must vary per venue');
});

check('a venue sub-shelf keeps its own name so two prices make sense', () => {
  // The taqueria sells a corn steak taco at $4.19 and a flour one at $4.67.
  // Folding "Tacos Flour/harina" into "Tacos" makes that read as a pricing bug.
  const organized = organizeMenuSections(
    [
      {
        category: 'Tacos',
        items: [
          { name: 'Taco Asada/Steak', price: '4.19' },
          { name: 'Taco Pollo/Chicken', price: '4.19' },
        ],
      },
      {
        category: 'Tacos Flour/harina',
        items: [
          { name: 'Flour Taco Asada/Steak', price: '4.67' },
          { name: 'Flour Taco Pollo/Chicken', price: '4.67' },
        ],
      },
    ],
    { subtype: 'mexican' },
  );
  const sections = organized.categories;
  const labels = sections.map((s) => s.category);
  assert.ok(
    labels.some((l) => /flour|harina/i.test(l)),
    `flour shelf must survive, got ${labels.join(', ')}`,
  );
  const flour = sections.find((s) => /flour|harina/i.test(s.category));
  assert.strictEqual(flour.items.length, 2);
  // And it belongs beside the corn tacos, not exiled to the end.
  const tacoIdx = labels.findIndex((l) => /^tacos$/i.test(l));
  const flourIdx = labels.findIndex((l) => /flour|harina/i.test(l));
  assert.ok(flourIdx === tacoIdx + 1, `flour shelf should follow Tacos, got ${labels.join(', ')}`);
});

check('a decorated heading still normalizes to its canonical shelf', () => {
  const organized = organizeMenuSections(
    [
      { category: 'Our Tacos', items: [{ name: 'Carne Asada Taco', price: '3.50' }] },
      { category: 'Beverages', items: [{ name: 'Horchata', price: '2.50' }] },
    ],
    { subtype: 'mexican' },
  );
  const labels = organized.categories.map((s) => s.category);
  assert.ok(labels.includes('Tacos'), `"Our Tacos" should be Tacos, got ${labels.join(', ')}`);
  assert.ok(labels.includes('Drinks'), `"Beverages" should be Drinks, got ${labels.join(', ')}`);
});

check('no tax statement means the cart shows a subtotal, never a total', () => {
  const policy = resolveTaxPolicy({ brand_entities: { usp: 'Family taqueria since 1998.' } });
  assert.strictEqual(policy.mode, 'unknown');
  assert.strictEqual(policy.rate, null);
  assert.match(policy.note, /checkout/i);
});

check('a stated rate is applied, an invented one never is', () => {
  const stated = resolveTaxPolicy({
    brand_entities: { about_story: { paragraphs: ['All orders are subject to 6% sales tax.'] } },
  });
  assert.strictEqual(stated.mode, 'exclusive');
  assert.strictEqual(stated.rate, 0.06);

  const silent = resolveTaxPolicy({ brand_entities: { about_story: { paragraphs: ['Open daily.'] } } });
  assert.strictEqual(silent.rate, null, 'silence must not yield a rate');
});

check('tax-inclusive pricing is labelled as such', () => {
  const policy = resolveTaxPolicy({
    brand_entities: { about_story: { paragraphs: ['All menu prices include sales tax.'] } },
  });
  assert.strictEqual(policy.mode, 'inclusive');
  assert.strictEqual(policy.rate, null);
});

check('an absurd scraped percentage is refused as a tax rate', () => {
  const policy = resolveTaxPolicy({
    brand_entities: { about_story: { paragraphs: ['Save 40% tax season special!'] } },
  });
  assert.notStrictEqual(policy.mode, 'exclusive');
  assert.strictEqual(policy.rate, null);
});

console.log(`\n${passed} checks passed`);
