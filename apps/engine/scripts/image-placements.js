'use strict';

/**
 * Venue-scoped image placement.
 *
 * Resolution order for menu items:
 *   1. Exact verified dish photo (item.image / caption / filename match)
 * Category photos belong to category headers, never individual dishes.
 * An item card receives media only when the source identifies that dish.
 *
 * Building/exterior shots are hero/about only. No cross-location rotation.
 */

const { resolveCategoryKey } = require('./category-food-images');

const FOOD_PHOTO_HOSTS = [
  'checkle.com',
  'yelpcdn',
  'tripadvisor',
  'zmenu',
  'toasttab.com',
  'cloudfront.net/restaurants',
  'doordash',
  'grubhub',
  'uber-eats',
  'singleplatform.com',
  'menupages.com',
  'cdn.shopify.com',
];

const PLACEMENT_POLICIES = {
  mexican: {
    menuPools: ['product', 'food'],
    heroPools: ['food', 'venue'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  coffee: {
    menuPools: ['product', 'food'],
    heroPools: ['venue', 'food', 'product'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue', 'product'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  brewery: {
    menuPools: ['product', 'food'],
    heroPools: ['venue', 'food'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  pub: {
    menuPools: ['product', 'food'],
    heroPools: ['venue', 'food'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  bbq: {
    menuPools: ['product', 'food'],
    heroPools: ['food', 'venue'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  bakery: {
    menuPools: ['product', 'food'],
    heroPools: ['food', 'venue', 'product'],
    aboutPools: ['food', 'venue'],
    heroVisualPools: ['food', 'product', 'venue'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
  default: {
    menuPools: ['product', 'food'],
    heroPools: ['food', 'venue', 'product'],
    aboutPools: ['venue', 'food'],
    heroVisualPools: ['food', 'venue', 'product'],
    allowBoardOnMenuItems: false,
    allowBoardOnHero: false,
    allowIllustrativeFallback: true,
  },
};

const EXTERIOR_CAPTION = /building|storefront|exterior|outside|facade|our location|front of|site[-_ ]?front|front[-_ ]?(?:pic|photo)|sign out|dine-in & carry out/i;

const PROTEIN_TOKENS = [
  'asada', 'pollo', 'carnitas', 'pastor', 'barbacoa', 'lengua', 'shrimp', 'camaron',
  'veggie', 'chicken', 'beef', 'pork', 'fish', 'steak',
];

const CATEGORY_FILE_HINTS = [
  ['taco', 'tacos'],
  ['burrito', 'burritos'],
  ['quesadilla', 'quesadillas'],
  ['torta', 'tortas'],
  ['nacho', 'nachos'],
  ['drink', 'drinks'],
  ['agua', 'drinks'],
  ['horchata', 'drinks'],
  ['side', 'sides'],
  ['chip', 'starters'],
  ['starter', 'starters'],
  ['appetizer', 'starters'],
  ['dessert', 'desserts'],
  ['coffee', 'coffee'],
  ['pastry', 'pastry'],
  ['pizza', 'pizza'],
  ['bbq', 'bbq'],
  ['burger', 'burgers'],
  ['sandwich', 'sandwiches'],
  ['salad', 'salads'],
  ['breakfast', 'breakfast'],
];

const VESSEL_TOKENS = [
  ['taco', 'tacos'],
  ['burrito', 'burritos'],
  ['quesadilla', 'quesadillas'],
  ['torta', 'tortas'],
  ['nacho', 'nachos'],
  ['sandwich', 'sandwiches'],
  ['burger', 'burgers'],
  ['salad', 'salads'],
  ['pizza', 'pizza'],
  ['bowl', 'bowls'],
];

function normUrl(url) {
  return String(url || '')
    .replace(/^https?:/i, '')
    .replace(/\?.*$/, '')
    .toLowerCase();
}

function itemKey(item) {
  return `${item.category || ''}|${item.name || ''}`.toLowerCase();
}

function resolvePolicy(subtype) {
  return { ...(PLACEMENT_POLICIES[subtype] || PLACEMENT_POLICIES.default) };
}

function vesselFamily(text) {
  const blob = String(text || '').toLowerCase();
  for (const [token, family] of VESSEL_TOKENS) {
    if (blob.includes(token)) return family;
  }
  return '';
}

function captionMatchesItem(caption, item, slugifyName) {
  const cap = String(caption || '').toLowerCase().trim();
  if (!cap || cap.length < 3 || EXTERIOR_CAPTION.test(cap)) return false;
  const name = String(item.name || '').toLowerCase();
  const itemVessel = vesselFamily(`${item.category || ''} ${name}`);
  const captionVessel = vesselFamily(cap);
  if (itemVessel && captionVessel && itemVessel !== captionVessel) return false;
  const proteinHit = PROTEIN_TOKENS.some((p) => name.includes(p) && cap.includes(p));
  // Protein alone is not enough when either side implies a vessel.
  if (proteinHit && (!itemVessel || !captionVessel || itemVessel === captionVessel)) {
    if (itemVessel && captionVessel) return true;
  }
  if (itemVessel && captionVessel && itemVessel === captionVessel && proteinHit) return true;
  if (/taco/i.test(name) && /taco/i.test(cap)) return true;
  if (/burrito/i.test(name) && /burrito/i.test(cap)) return true;
  if (/quesadilla/i.test(name) && /quesadilla/i.test(cap)) return true;
  if (/torta/i.test(name) && /torta/i.test(cap)) return true;
  if (/nacho/i.test(name) && /nacho/i.test(cap)) return true;
  const skip = new Set(['served', 'with', 'onions', 'cilantro', 'lettuce', 'tomatoes', 'single', 'double']);
  const tokens = slugifyName(item.name)
    .split('-')
    .filter((t) => t.length > 3 && !skip.has(t));
  if (!tokens.length) return false;
  const hits = tokens.filter((t) => cap.includes(t)).length;
  return hits >= Math.min(2, Math.max(1, tokens.length - 1));
}

const WRONG_VENUE = /pizza hut|starbucks|steak 'n shake|panera|taco bell|mcdonald|burger king|wendy|subway|chipotle|domino/i;

function captionMatchesBusiness(caption, businessName) {
  const cap = String(caption || '').toLowerCase();
  if (!cap) return true;
  const tokens = String(businessName || '')
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g)
    ?.filter((t) => !['tacos', 'taqueria', 'restaurant', 'coffee', 'grill'].includes(t)) || [];
  if (WRONG_VENUE.test(cap) && !tokens.some((t) => cap.includes(t))) return false;
  return true;
}

function categoryKeyFromUrl(url) {
  const file = String(url || '')
    .toLowerCase()
    .split(/[?#]/)[0]
    .split('/')
    .pop() || '';
  for (const [token, key] of CATEGORY_FILE_HINTS) {
    if (new RegExp(`(?:^|[-_])menu[-_]?${token}|category[-_]?${token}|${token}s?(?:[-_.]|$)`).test(file)) {
      return key;
    }
  }
  for (const [token, key] of CATEGORY_FILE_HINTS) {
    if (file.includes(token)) return key;
  }
  return '';
}

function resolveCategoryKeyFromItem(item) {
  return resolveCategoryKey(item);
}

function createImagePlacementPlan({
  allSourceImages = [],
  imageRoles = {},
  imageMeta = {},
  allowedCheckleAlbums = [],
  businessName = '',
  menuItems = [],
  categoryImages = {},
  subtype = 'default',
  helpers = {},
}) {
  const {
    isMenuBoardImage = () => false,
    isLogoUrl = () => false,
    isVenueImageUrl = () => false,
    isProductUrl = () => false,
    normalizeShopifyImageUrl = (u) => u,
    secureAssetUrl = (u) => u,
    slugifyName = (s) => String(s || '').toLowerCase().replace(/\s+/g, '-'),
    imageMatchesItem = () => false,
    scoreImageUrl = () => 0,
  } = helpers;

  const used = new Set();
  const dishImageOwners = new Map();
  const menuAssignments = new Map();
  const menuProvenance = new Map();
  const categoryAssignments = new Map();
  const pools = { board: [], product: [], food: [], venue: [], other: [], category: [] };

  function metaFor(url) {
    const norm = normalizeShopifyImageUrl(url) || url;
    return imageMeta[norm] || imageMeta[url] || {};
  }

  function isExteriorPhoto(url) {
    const m = metaFor(url);
    if (m.exterior) return true;
    const cap = m.caption || '';
    return EXTERIOR_CAPTION.test(`${url} ${cap}`);
  }

  function isMisattributed(url) {
    const m = metaFor(url);
    if (m.misattributed) return true;
    return !captionMatchesBusiness(m.caption, businessName);
  }

  function verifiedCategoryKey(url) {
    const meta = metaFor(url);
    const declared = String(meta.verified_category || meta.category || '').trim();
    if (declared) return resolveCategoryKey({ category: declared, name: declared });
    const caption = String(meta.caption || '').trim();
    return caption ? categoryKeyFromUrl(caption) : '';
  }

  function classify(url) {
    const lower = (url || '').toLowerCase();
    if (!url || isLogoUrl(url) || isMisattributed(url)) return null;
    if (isMenuBoardImage(url)) return 'board';
    if (isExteriorPhoto(url)) return 'venue';
    if (categoryKeyFromUrl(url)) return 'category';
    if (isProductUrl(url) || /cdn\/shop\/products/i.test(lower)) return 'product';
    if (FOOD_PHOTO_HOSTS.some((h) => lower.includes(h))) return 'food';
    if (isVenueImageUrl(url)) return 'venue';
    return 'other';
  }

  function addToPool(type, url) {
    const secured = secureAssetUrl(normalizeShopifyImageUrl(url) || url);
    if (!secured) return;
    const key = normUrl(secured);
    if (pools[type].some((u) => normUrl(u) === key)) return;
    pools[type].push(secured);
  }

  for (const url of allSourceImages) {
    const type = classify(url);
    if (type) addToPool(type, url);
  }

  for (const type of Object.keys(pools)) {
    pools[type].sort((a, b) => scoreImageUrl(b) - scoreImageUrl(a));
  }

  for (const [cat, url] of Object.entries(categoryImages || {})) {
    const secured = secureAssetUrl(normalizeShopifyImageUrl(url) || url);
    if (secured && !isMenuBoardImage(secured) && !isExteriorPhoto(secured)) {
      const key = resolveCategoryKey({ category: cat, name: cat });
      if (verifiedCategoryKey(secured) === key && !categoryAssignments.has(key)) {
        categoryAssignments.set(key, secured);
      }
    }
  }
  for (const url of [...pools.category, ...pools.food, ...pools.product]) {
    const key = categoryKeyFromUrl(url);
    if (key && verifiedCategoryKey(url) === key && !categoryAssignments.has(key)) {
      categoryAssignments.set(key, url);
    }
  }

  function claim(url) {
    if (!url) return '';
    const key = normUrl(url);
    if (used.has(key)) return '';
    used.add(key);
    return url;
  }

  function claimFromPools(poolNames, { exclude = [], prefer = null, allowBoard = false } = {}) {
    const excludeSet = new Set(exclude.map(normUrl));
    if (prefer && !isMenuBoardImage(prefer) && (allowBoard || !isMenuBoardImage(prefer))) {
      const p = secureAssetUrl(normalizeShopifyImageUrl(prefer) || prefer);
      const pk = normUrl(p);
      if (p && !used.has(pk) && !excludeSet.has(pk) && (allowBoard || !isMenuBoardImage(p))) {
        used.add(pk);
        return p;
      }
    }
    for (const poolName of poolNames) {
      if (poolName === 'board' && !allowBoard) continue;
      for (const url of pools[poolName] || []) {
        const key = normUrl(url);
        if (used.has(key) || excludeSet.has(key)) continue;
        if (isMenuBoardImage(url) && !allowBoard) continue;
        used.add(key);
        return url;
      }
    }
    return '';
  }

  function rankCandidatesForItem(item) {
    const scored = [];
    for (const url of allSourceImages) {
      if (isLogoUrl(url) || isMenuBoardImage(url) || isExteriorPhoto(url)) continue;
      const cap = metaFor(url).caption || '';
      const capMatch = captionMatchesItem(cap, item, slugifyName);
      const nameMatch = imageMatchesItem(url, item);
      if (!capMatch && !nameMatch) continue;
      let score = scoreImageUrl(url);
      if (capMatch) score += 40;
      if (nameMatch) score += 30;
      scored.push({ url: secureAssetUrl(normalizeShopifyImageUrl(url) || url), score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.url);
  }

  function normalizedItemTokens(item) {
    const ignored = new Set([
      'with', 'and', 'the', 'style', 'regular', 'small', 'large', 'single', 'double',
      'combo', 'plate', 'order',
    ]);
    return slugifyName(item?.name || '')
      .split('-')
      .filter((token) => token.length > 2 && !ignored.has(token));
  }

  function sameDishFamily(a, b) {
    const leftVessel = vesselFamily(`${a?.category || ''} ${a?.name || ''}`);
    const rightVessel = vesselFamily(`${b?.category || ''} ${b?.name || ''}`);
    if (leftVessel && rightVessel && leftVessel !== rightVessel) return false;
    const left = normalizedItemTokens(a);
    const right = normalizedItemTokens(b);
    if (!left.length || !right.length) return false;
    const leftProtein = PROTEIN_TOKENS.find((token) => left.includes(token));
    const rightProtein = PROTEIN_TOKENS.find((token) => right.includes(token));
    if (leftProtein && rightProtein && leftProtein !== rightProtein) return false;
    if (leftVessel && rightVessel) {
      return Boolean(leftProtein && rightProtein && leftProtein === rightProtein);
    }
    const overlap = left.filter((token) => right.includes(token)).length;
    return overlap >= Math.max(2, Math.min(left.length, right.length));
  }

  function claimDish(url, item) {
    if (!url) return '';
    const key = normUrl(url);
    const owner = dishImageOwners.get(key);
    if (owner && !sameDishFamily(owner, item)) return '';
    if (!owner) {
      dishImageOwners.set(key, item);
      used.add(key);
    }
    return url;
  }

  const heroFood = pools.food.filter((u) => !isExteriorPhoto(u));
  const hero =
    claimFromPools(['food'], { prefer: imageRoles.hero && !isExteriorPhoto(imageRoles.hero) ? imageRoles.hero : null }) ||
    (heroFood.length ? claim(heroFood[0]) : '') ||
    claimFromPools(['venue'], { prefer: imageRoles.hero }) ||
    claimFromPools(['product', 'other'], { allowBoard: false });

  const about =
    claimFromPools(['venue'], {
      prefer: imageRoles.about,
      exclude: hero ? [hero] : [],
    }) ||
    claimFromPools(['food'], {
      exclude: [hero].filter(Boolean),
    }) ||
    '';

  const heroVisual =
    claimFromPools(['food'], { exclude: [hero, about].filter(Boolean) }) ||
    claimFromPools(['venue'], { exclude: [hero, about].filter(Boolean) }) ||
    '';

  // Slots below exist so photography is spread across the site instead of
  // piling into a single "view menu board photos" accordion at the bottom of
  // the menu page. Each is claimed here so no two slots show the same picture.
  //
  // Contact prefers an exterior/venue shot: a visitor on that page is trying to
  // find and recognise the building.
  const contact =
    claimFromPools(['venue'], { exclude: [hero, about, heroVisual].filter(Boolean) }) ||
    claimFromPools(['food'], { exclude: [hero, about, heroVisual].filter(Boolean) }) ||
    '';

  // The menu page header wants appetite appeal, so food leads here.
  const menuHeader =
    claimFromPools(['food', 'product'], {
      exclude: [hero, about, heroVisual, contact].filter(Boolean),
    }) || '';

  for (const item of menuItems) {
    let assigned = '';
    let provenance = '';
    const catKey = resolveCategoryKeyFromItem(item);

    const direct = secureAssetUrl(normalizeShopifyImageUrl(item.image) || item.image || '');
    if (direct && !isMenuBoardImage(direct) && !isExteriorPhoto(direct)) {
      const isCategorySoft = item.image_source === 'category';
      // An image paired directly with an extracted item is stronger evidence
      // than its often-opaque CDN filename. Obvious venue/category assets are
      // still rejected above and below.
      if (!isCategorySoft && !isLogoUrl(direct)) {
        assigned = claimDish(direct, item);
        provenance = 'dish';
      } else if (isCategorySoft) {
        if (verifiedCategoryKey(direct) === catKey && !categoryAssignments.has(catKey)) {
          categoryAssignments.set(catKey, direct);
        }
      }
    }

    if (!assigned) {
      const matches = rankCandidatesForItem(item);
      assigned = matches.map((u) => claimDish(u, item)).find(Boolean) || '';
      if (assigned) provenance = 'dish';
    }

    if (assigned && provenance === 'dish' && !categoryAssignments.has(catKey)) {
      categoryAssignments.set(catKey, assigned);
    }

    menuAssignments.set(itemKey(item), assigned || '');
    menuProvenance.set(itemKey(item), provenance);
  }

  function getMenuItemImage(item) {
    return menuAssignments.get(itemKey(item)) || '';
  }

  function getMenuItemProvenance(item) {
    return menuProvenance.get(itemKey(item)) || '';
  }

  function getMenuCategoryImage(categoryOrItem) {
    if (typeof categoryOrItem === 'string') {
      const key = resolveCategoryKey({ category: categoryOrItem, name: categoryOrItem });
      return categoryAssignments.get(key) || '';
    }
    const key = resolveCategoryKeyFromItem(categoryOrItem || {});
    return categoryAssignments.get(key) || '';
  }

  function itemHasRealImage(item) {
    const src = getMenuItemProvenance(item);
    return Boolean(getMenuItemImage(item)) && src === 'dish';
  }

  /**
   * Which menu section a board photo actually shows, from its filename or
   * caption ("menu-tacos_orig.jpg", a caption reading "Tacos").
   */
  function boardCategoryKey(url) {
    const meta = metaFor(url);
    return categoryKeyFromUrl(url) || categoryKeyFromUrl(meta.caption || '');
  }

  // A board photographing the tacos section belongs beside the tacos, not in a
  // pile at the foot of the page. Kept in its own channel rather than mixed
  // into categoryAssignments so dish-photo coverage stays an honest measure of
  // real photography.
  const boardCategoryAssignments = new Map();
  for (const url of pools.board) {
    const key = boardCategoryKey(url);
    if (key && !boardCategoryAssignments.has(key)) boardCategoryAssignments.set(key, url);
  }

  /** The section key a board is known to depict, or '' when the source is silent. */
  function getBoardSection(url) {
    const key = normUrl(url);
    for (const [catKey, boardUrl] of boardCategoryAssignments) {
      if (normUrl(boardUrl) === key) return catKey;
    }
    return '';
  }

  function getBoardForCategory(categoryOrItem) {
    const key =
      typeof categoryOrItem === 'string'
        ? resolveCategoryKey({ category: categoryOrItem, name: categoryOrItem })
        : resolveCategoryKeyFromItem(categoryOrItem || {});
    return boardCategoryAssignments.get(key) || '';
  }

  function getMenuBoards(limit = 8) {
    return pools.board.slice(0, limit);
  }

  /** Boards that match no menu section, so callers can avoid re-showing placed ones. */
  function getUnplacedBoards(limit = 8) {
    const placed = new Set([...boardCategoryAssignments.values()].map(normUrl));
    return pools.board.filter((url) => !placed.has(normUrl(url))).slice(0, limit);
  }

  /**
   * Genuine photography left over after every editorial slot is filled, for a
   * gallery strip. Menu boards are excluded: they are documents to read, not
   * images to look at, and belong with the menu.
   */
  /**
   * How many gallery-worthy photos remain. Must not claim anything: layout
   * planning asks this before rendering decides what to use.
   */
  function countGalleryCandidates() {
    const seen = new Set();
    let count = 0;
    for (const url of [...pools.food, ...pools.venue, ...pools.product]) {
      const key = normUrl(url);
      if (used.has(key) || seen.has(key)) continue;
      if (isMenuBoardImage(url) || isLogoUrl(url)) continue;
      seen.add(key);
      count += 1;
    }
    return count;
  }

  function getGalleryImages(limit = 6) {
    const out = [];
    for (const url of [...pools.food, ...pools.venue, ...pools.product]) {
      if (out.length >= limit) break;
      const key = normUrl(url);
      if (used.has(key)) continue;
      if (isMenuBoardImage(url) || isLogoUrl(url)) continue;
      used.add(key);
      out.push(url);
    }
    return out;
  }

  return {
    getMenuItemImage,
    getMenuItemProvenance,
    getMenuCategoryImage,
    itemHasRealImage,
    getMenuBoards,
    getUnplacedBoards,
    getBoardForCategory,
    getBoardSection,
    getGalleryImages,
    countGalleryCandidates,
    getHeroImage: () => hero,
    getAboutImage: () => about,
    getHeroVisualImage: () => heroVisual,
    getContactImage: () => contact,
    getMenuHeaderImage: () => menuHeader,
    getReservedUrls: () => [...used],
    getPoolStats: () => ({
      food: pools.food.length,
      product: pools.product.length,
      venue: pools.venue.length,
      board: pools.board.length,
      category: categoryAssignments.size,
      menuAssigned: [...menuAssignments.values()].filter(Boolean).length,
      menuVerified: [...menuProvenance.values()].filter((p) => p === 'dish').length,
      menuIllustrative: [...menuProvenance.values()].filter((p) => p === 'illustrative').length,
    }),
  };
}

module.exports = {
  createImagePlacementPlan,
  PLACEMENT_POLICIES,
  captionMatchesItem,
  resolveCategoryKeyFromItem,
  categoryKeyFromUrl,
};
