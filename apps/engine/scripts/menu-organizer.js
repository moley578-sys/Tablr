/**
 * Menu organization — size tiers, category normalization, modifier inference.
 * Used by generate.js for any restaurant theme (taqueria, coffee, classic, etc.).
 */

const CATEGORY_ALIASES = {
  tacos: 'Tacos',
  taco: 'Tacos',
  burritos: 'Burritos',
  burrito: 'Burritos',
  'wet burrito': 'Burritos',
  quesadillas: 'Quesadillas',
  quesadilla: 'Quesadillas',
  tostadas: 'Tostadas',
  tostada: 'Tostadas',
  tortas: 'Tortas',
  torta: 'Tortas',
  tamales: 'Tamales',
  tamale: 'Tamales',
  nachos: 'Nachos',
  nacho: 'Nachos',
  alambres: 'Alambres',
  alambre: 'Alambres',
  gorditas: 'Gorditas',
  gordita: 'Gorditas',
  flautas: 'Flautas',
  flauta: 'Flautas',
  fajitas: 'Fajitas',
  fajita: 'Fajitas',
  plates: 'Plates',
  plate: 'Plates',
  combos: 'Combos',
  combo: 'Combos',
  sides: 'Sides',
  side: 'Sides',
  drinks: 'Drinks',
  drink: 'Drinks',
  beverages: 'Drinks',
  beverage: 'Drinks',
  breakfast: 'Breakfast',
  desserts: 'Desserts',
  dessert: 'Desserts',
  salads: 'Salads',
  salad: 'Salads',
  soups: 'Soups',
  soup: 'Soups',
  coffee: 'Coffee',
  espresso: 'Espresso',
  tea: 'Tea',
  bakery: 'Bakery',
  pastries: 'Pastry',
  pastry: 'Pastry',
  mains: 'Mains',
  main: 'Mains',
  entrees: 'Mains',
  appetizers: 'To Start',
  appetizer: 'To Start',
  starters: 'To Start',
};

const MEXICAN_CATEGORY_ORDER = [
  'Breakfast',
  'Tacos',
  'Burritos',
  'Quesadillas',
  'Tostadas',
  'Tortas',
  'Tamales',
  'Gorditas',
  'Flautas',
  'Alambres',
  'Fajitas',
  'Plates',
  'Combos',
  'Nachos',
  'Salads',
  'Soups',
  'Sides',
  'Drinks',
  'Desserts',
  'Pastry',
  'Coffee',
  'Espresso',
  'Brewing Gear',
  'Subscriptions',
  'Merchandise',
  'Tea',
  'Mains',
  'Menu',
  'More to Explore',
];

const DEFAULT_CATEGORY_ORDER = [
  'To Start',
  'Breakfast',
  'Mains',
  'Sides',
  'Drinks',
  'Desserts',
  'Menu',
  'More to Explore',
];

const PROTEIN_CHOICES = [
  { label: 'Asada (Steak)', price_delta: 0 },
  { label: 'Pollo (Chicken)', price_delta: 0 },
  { label: 'Al Pastor', price_delta: 0 },
  { label: 'Barbacoa', price_delta: 0 },
  { label: 'Chorizo', price_delta: 0 },
  { label: 'Lengua', price_delta: 0 },
  { label: 'Carnitas', price_delta: 0 },
  { label: 'Camarón (Shrimp)', price_delta: 0 },
  { label: 'Vegetarian', price_delta: 0 },
];

const TOPPING_CHOICES = [
  { label: 'No Onions', price_delta: 0 },
  { label: 'No Cilantro', price_delta: 0 },
  { label: 'Extra Cheese', price_delta: 0 },
  { label: 'Extra Salsa', price_delta: 0 },
  { label: 'No Sour Cream', price_delta: 0 },
  { label: 'Add Guacamole', price_delta: 0 },
];

const ACRONYMS = new Set(['BBQ', 'BLT', 'IPA', 'PBJ', 'NY', 'LA', 'SF', 'DIY', 'XL', 'BYO']);

function titleCaseWords(text) {
  return String(text || '')
    .split(/(\s+)/)
    .map((word) => {
      const bare = word.replace(/[^A-Za-z]/g, '').toUpperCase();
      if (ACRONYMS.has(bare)) return word.toUpperCase();
      return word.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    })
    .join('');
}

function classifyMenuSize(itemCount) {
  if (itemCount <= 14) return 'small';
  if (itemCount <= 45) return 'medium';
  return 'large';
}

function isDescriptionAsName(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (/^served with /i.test(n)) return true;
  if (/^(?:with |topped with |includes )/i.test(n)) return true;
  // Accompaniment notes scraped as their own rows. A taqueria menu produced
  // "Comes with beans" and "Roast green served with beans only" as $4.79 items,
  // because the printed menu prints them under the dish they belong to.
  if (/^comes with\b/i.test(n)) return true;
  if (/\bserved with\b/i.test(n) && /\bonly\b\s*$/i.test(n)) return true;
  if (/^(?:choice|choose) of\b/i.test(n)) return true;
  if (n.length > 72 && !/\$/.test(n)) return true;
  if (/menu prices|585-1085|\(\d{3}\)\s*\d{3}-\d{4}/i.test(n)) return true;
  if (/^(?:(?:buy|purchase)\s+)?e?\s*gift\s*cards?\b/i.test(n)) return true;
  if (/^brewing gear$/i.test(n)) return true;
  return false;
}

// Payment/deposit rows and truncated scrape fragments are not dishes.
function isNonDishRow(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (/^#{1,6}\s*/.test(n)) return true; // markdown heading captured as a row
  if (/^deposit\b/i.test(n)) return true;
  if (/\bwith\s*\$?\d*\s*deposit\b/i.test(n)) return true;
  if (/\bdeposit\s*\(/i.test(n)) return true;
  if (/[({[]\s*$/.test(n)) return true; // "Deposit ("
  if (/\b(?:with|and|for|plus)\s*$/i.test(n)) return true; // "Turkey with"
  if (/^(?:pre[\s-]?order|balance|remaining balance|tip|gratuity|service fee|delivery fee)\b/i.test(n)) {
    return true;
  }
  // Navigation labels, template placeholders and storefront chrome that the
  // scraper picked up alongside real rows.
  if (/^(?:order (?:online|now|ahead)|view (?:menu|preferences|cart)|shop(?:\s+now)?|checkout|sign in|log in|search|home)$/i.test(n)) {
    return true;
  }
  if (/^[{[<]|[}\]>]$/.test(n) && /title|name|price|item/i.test(n)) return true;
  if (
    /^free shipping|^spend\b.*\bsave\b|^shipping\b|order qualifies for free shipping|free shipping spend/i.test(
      n,
    )
  ) {
    return true;
  }
  // Unorderable rows have no place on a live ordering menu.
  if (/\b(?:out of stock|sold out|unavailable)\b/i.test(n)) return true;
  // Markdown link fragments and site chrome from storefront scrapes.
  if (/^[[\]]/.test(n)) return true;
  if (/\bfrom$/i.test(n) || /\$\s*\d/.test(n)) return true;
  if (/^(?:create account|careers|newsletter|privacy|terms|faq|blog|shop all|wholesale login|sign up|subscribe|contact us|about us|our story|locations?|press)$/i.test(n)) {
    return true;
  }
  return false;
}

// "S26. 无骨排 Boneless Spare Rib" / "A1. Pad Thai" — POS codes aren't part of
// the dish name.
// Menu codes ("C6.", "12)", "S 7.") are printed so guests can order by number.
// The space in "S 7." was previously unmatched, so that code reached the page.
function stripMenuCode(name) {
  return String(name || '')
    .replace(/^[#*\u2022\s]*(?:[A-Z]{0,2}\s?\d{1,3}[.)]|\d{1,3}\s*[.)])\s*/, '')
    .replace(/^[#*\u2022\s]+/, '')
    .trim();
}

// Items whose scraped price is implausible for the dish (misaligned price columns).
const CHEAP_ITEM_HINT =
  /\b(water|bottle|soda|pop|can|cup|tortillas?|salsa|sour cream|chips|gravy|rice|beans|side|extra|onions?|jalape[nñ]os?|napkin|utensil|sauce)\b/i;

// Money inside a price field, with or without a currency mark. Leading-dot
// amounts (".50") are matched explicitly so they are not read as 50.
const MONEY_TOKEN = /(\$\s*)?(\d+(?:\.\d{1,2})?|\.\d{1,2})/g;

/**
 * Every price a field actually states, in order.
 *
 * Deleting the non-digits and parsing the remainder invented prices that appear
 * nowhere on the menu: "3.50 / 6.00" parsed as 3.506, "8-12" as 812. Those
 * values then skewed the median and tripped the plausibility guard, so a real
 * dish could be demoted for a price it never had. Digits are never joined
 * across a separator here.
 *
 * Currency-marked amounts win over bare ones: in "2 for $5" the 2 is a count.
 */
function parsePriceTokens(raw) {
  if (raw === undefined || raw === null) return [];
  const text = String(raw).trim();
  if (!text) return [];
  const marked = [];
  const bare = [];
  for (const match of text.matchAll(MONEY_TOKEN)) {
    const value = parseFloat(match[2].startsWith('.') ? `0${match[2]}` : match[2]);
    if (!Number.isFinite(value) || value <= 0) continue;
    (match[1] ? marked : bare).push(value);
  }
  return [...new Set(marked.length ? marked : bare)];
}

/** The lowest price stated, for medians and comparisons. 0 when none. */
function priceValue(raw) {
  const values = parsePriceTokens(raw);
  return values.length ? Math.min(...values) : 0;
}

function isPlausibleItemPrice(name, price, medianPrice = 0) {
  const p = priceValue(price);
  if (!p) return true;
  if (CHEAP_ITEM_HINT.test(String(name || '')) && p > 25) return false;
  if (medianPrice > 0 && p > medianPrice * 8 && CHEAP_ITEM_HINT.test(String(name || ''))) return false;
  return true;
}

// ── Semantic category taxonomy ───────────────────────────
// Roles drive menu ordering for every niche: openers first, mains next,
// accompaniments after the food, drinks and retail last. Unknown categories
// resolve to `main` so they never sort behind Sides/Drinks.
const CATEGORY_ROLE_RANK = {
  signature: 0,
  breakfast: 1,
  starter: 2,
  main: 3,
  kids: 4,
  seasonal: 5,
  soup_salad: 6,
  side: 7,
  dessert: 8,
  drink: 9,
  retail: 10,
};

function categoryRole(category, subtype = 'default') {
  const c = String(category || '').toLowerCase().trim();
  if (!c) return 'main';

  if (
    /merch|apparel|gift\s*card|brewing gear|subscription|equipment|retail|swag|vessels?|drinkware|glassware|mugs?|tumblers?|to\s*go\s*(?:beer|packs?)|beans? to (?:go|brew)|whole bean/i.test(c)
  ) {
    return 'retail';
  }
  if (/signature|specialt|chef|featured|favorite|house pick|most popular/i.test(c)) return 'signature';
  if (/\bkids?\b|children|little ones|junior/i.test(c)) return 'kids';
  if (/breakfast|brunch|morning/i.test(c)) return 'breakfast';
  if (/thanksgiving|holiday|christmas|easter|seasonal|catering|party pack|family (?:meal|pack)|bulk/i.test(c)) {
    return 'seasonal';
  }
  if (/dessert|sweet|pan dulce|ice cream|churro|cookie|cake|pie shop/i.test(c)) return 'dessert';

  // Coffee/tea are the main product for coffee shops, drinks elsewhere.
  const coffeeIsMain = subtype === 'coffee' || subtype === 'bakery';
  if (/coffee|espresso|tea|matcha|chai|latte|brew/i.test(c)) {
    return coffeeIsMain ? 'main' : 'drink';
  }
  if (/drink|beverage|soda|juice|agua|refresco|smoothie|shake|cocktail|beer|wine|cider|seltzer|taproom|on tap|draft/i.test(c)) {
    return 'drink';
  }
  if (/side|extra|add[\s-]?on|topping|condiment|a la carte|sauces?/i.test(c)) return 'side';
  if (/soup|salad/i.test(c)) return 'soup_salad';
  if (/appetizer|starter|to start|antojito|small (?:plate|bite)|snack|nacho|chip|dip|share/i.test(c)) {
    return 'starter';
  }
  if (/pastry|pastries|bakery|bread|bagel|donut|muffin|croissant/i.test(c)) {
    return coffeeIsMain ? 'main' : 'starter';
  }
  if (
    /taco|burrito|quesadilla|torta|tostada|gordita|flauta|alambre|enchilada|fajita|tamale|plate|combo|main|entree|dinner|pizza|pie|sandwich|burger|bbq|brisket|rib|smoke|bowl|wrap|noodle|pho|rice plate|special/i.test(
      c,
    )
  ) {
    return 'main';
  }
  return 'main';
}

// The category a venue is actually known for leads its role group.
const SUBTYPE_LEAD_CATEGORY = {
  coffee: /coffee|espresso|drip|pour[\s-]?over/i,
  bakery: /pastr|bread|bake|donut|croissant|cake/i,
  mexican: /taco/i,
  pizza: /pizza|pie/i,
  bbq: /bbq|brisket|smoke|rib|by the pound/i,
  brewery: /beer|taproom|on tap|draft/i,
  pub: /drink|beer|cocktail|burger|entree/i,
};

function categoryRoleRank(category, subtype) {
  const role = categoryRole(category, subtype);
  return CATEGORY_ROLE_RANK[role] ?? CATEGORY_ROLE_RANK.main;
}

// Beverages are recognised across every niche so drinks always land in their
// own section instead of being buried under Mains.
// Note: plain "beer" must not match food like "Beer Battered Onion Rings".
const BEVERAGE_NAME =
  /\b(agua fresca|agua|horchata|jarritos?|jamaica|tamarindo|refresco|sodas?|soft drinks?|pop\b|cola|coke|pepsi|sprite|fanta|lemonade|limonada|iced tea|sweet tea|juice|jugo|smoothie|milkshake|shake|bottled water|water bottle|sparkling water|snapple|cerveza|lager|pilsner|\bipa\b|stout|porter|ale\b|cider|wine|sangria|margarita|michelada|cocktail|mocktail|kombucha|seltzer|hard seltzer|root beer|(?:draft\s+)?beers?(?!\s+battered))\b/i;

// A canned beer carries no beverage keyword ("Odd Brothers - Ocean Man 16oz
// Can"), so the serving format is the only reliable signal that the row is a
// drink rather than a plate of food.
const PACKAGED_DRINK_FORMAT = /\b\d+(?:\.\d+)?\s*oz\.?\s*(?:can|bottle)s?\b/i;
const DRAFT_DRINK_FORMAT = /\b(?:on\s+(?:draft|tap)|draught|draft\s+pour|pint\s+pour|taster\s+flight)\b/i;
const HOT_DRINK_NAME =
  /\b(coffee|espresso|latte|cappuccino|americano|macchiato|mocha|cold\s*brew|matcha|chai|tea|cocoa|juice|milk)\b/i;

// Bare taco fillings sold by the piece — "Al Pastor", "Lengua", "Carnitas".
const TACO_FILLING =
  /^(?:al\s+pastor|pastor|asada|carne\s+asada|pollo|chicken|lengua|chorizo|carnitas|barbacoa|birria|camar[oó]n|pescado|tripa|cabeza|suadero|buche|chicharr[oó]n|veggie|vegetariano?|vegetarian)$/i;

function inferCategoryFromName(name, subtype = 'default') {
  const lower = String(name || '').toLowerCase();
  if (/^e?\s*gift\s*card/i.test(lower)) return '';
  if (/kalita|aeropress|dripper|grinder|brewer|breville|chemex|french press|pour-over|gear|mug|tumbler|scale/i.test(lower)) {
    return 'Brewing Gear';
  }
  if (/subscription|subscribe/i.test(lower)) return 'Subscriptions';
  if (/apparel|hoodie|shirt|\btee\b|longsleeve|long sleeve|crewneck|\bcrew\b|sweatshirt|\bhat\b|\bcap\b|beanie|merch|tote|socks?|patch/i.test(lower)) {
    return 'Merchandise';
  }
  if (/^reko$|placebo|single origin|blend|decaf|espresso|roast|coffee|muñoz|ortega/i.test(lower)) return 'Coffee';
  if (subtype === 'mexican' || /taco|burrito|quesadilla|mexican|caporal/i.test(lower)) {
    if (/^taco| taco|tacos/i.test(lower) || /\btaco\b/.test(lower)) return 'Tacos';
    if (/burrito|mojado|wet burrito/i.test(lower)) return 'Burritos';
    if (/quesadilla/i.test(lower)) return 'Quesadillas';
    if (/tostada/i.test(lower)) return 'Tostadas';
    if (/torta/i.test(lower)) return 'Tortas';
    if (/tamale/i.test(lower)) return 'Tamales';
    if (/nacho/i.test(lower)) return 'Nachos';
    if (/alambre/i.test(lower)) return 'Alambres';
    if (/gordita/i.test(lower)) return 'Gorditas';
    if (/flauta|dorado/i.test(lower)) return 'Flautas';
    if (/fajita/i.test(lower)) return 'Fajitas';
    if (/rice|beans|refried|side/i.test(lower)) return 'Sides';
    if (/breakfast|chilaquile|huevos/i.test(lower)) return 'Breakfast';
    if (/^(?:elote|esquites?|street corn)\b/i.test(lower)) return 'Sides';
    if (/chips?\s*(?:&|and)\s*(?:\w+\s+)?(?:salsa|queso|guac)/i.test(lower)) return 'Starters';
    // A bare filling name on a taqueria menu is a taco variety, not an entrée.
    // Vessels ("Torta de Carnitas") already matched above, so this is safe.
    if (TACO_FILLING.test(lower.trim())) return 'Tacos';
  }
  if (BEVERAGE_NAME.test(lower)) return 'Drinks';
  if (PACKAGED_DRINK_FORMAT.test(lower) && !DISH_TOKENS.test(lower)) return 'Drinks';
  if (/coffee|espresso|latte|cappuccino|americano|macchiato|mocha|cold brew/i.test(lower)) return 'Coffee';
  if (/\btea\b|matcha|chai/i.test(lower)) return 'Tea';
  if (/hot chocolate|hot cocoa|steamer/i.test(lower)) return 'Drinks';
  // Split what would otherwise collapse into one giant "Mains" list.
  if (/by the pound|\bper lb\b|\bpound\b/i.test(lower)) return 'By the Pound';
  // Barbecue buckets belong to smokehouse-style venues; a taqueria with one
  // rib plate should not sprout a Smokehouse section.
  if (
    subtype !== 'mexican' &&
    /brisket|pulled (?:pork|chicken|beef)|burnt ends|\bribs?\b|smoked (?:turkey|sausage|chicken)|pit\b/i.test(lower)
  ) {
    return /sandwich|sammie|sub\b|hoagie|bun\b/i.test(lower) ? 'Sandwiches' : 'Smokehouse';
  }
  if (/sandwich|sammie|hoagie|\bsub\b|panini|\bmelt\b|\bblt\b|\bclub\b|\bwrap\b/i.test(lower)) return 'Sandwiches';
  if (/burger|cheeseburger|patty melt/i.test(lower)) return 'Burgers';
  if (/pizza|calzone|stromboli/i.test(lower) && subtype !== 'seafood') return 'Pizza';
  if (/\bpho\b|vermicelli|ramen|noodle|lo mein|pad thai/i.test(lower)) return 'Noodles';
  if (/spring roll|egg roll|dumpling|wing|nachos|\bdip\b|\bfries\b|tots/i.test(lower)) return 'Starters';
  if (/omelet|scramble|\begg\b|pancake|waffle|french toast|biscuit|bagel|granola|oatmeal/i.test(lower)) {
    return 'Breakfast';
  }
  if (/salad/i.test(lower)) return 'Salads';
  if (/soup|chowder|\bstew\b/i.test(lower)) return 'Soups';
  if (/ice cream|gelato|churro|flan|pudding|cheesecake|brownie/i.test(lower)) return 'Desserts';
  if (/cookie|cake|croissant|pastry|bread|muffin|donut|scone|tart|roll\b/i.test(lower)) return 'Pastry';
  if (/steak|medallion|ribeye|salmon|chicken (?:dinner|plate)|\bplate\b|\bplatter\b|\bbowl\b|\bcombo\b/i.test(lower)) {
    return 'Plates';
  }
  return '';
}

// Words that decorate a heading without changing what is on the shelf.
const SHELF_FILLER =
  /^(?:our|the|all|a|an|fresh|homemade|house|specialty|specialties|menu|items?|selection|selections|choose|from|only|de|del|la|el|los|las|y|and|或)$/i;

/**
 * Tokens in a heading that survive after removing the canonical shelf name and
 * filler — "tacos flour/harina" minus "tacos" leaves flour/harina, which is a
 * real distinction the venue prices differently.
 */
function shelfQualifiers(label, aliasKey) {
  const aliasWords = new Set(String(aliasKey).toLowerCase().split(/\s+/).filter(Boolean));
  const singular = (word) => word.replace(/s$/, '');
  return String(label)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .filter((word) => {
      if (aliasWords.has(word) || aliasWords.has(singular(word))) return false;
      for (const alias of aliasWords) {
        if (singular(alias) === singular(word)) return false;
      }
      return !SHELF_FILLER.test(word);
    });
}

function normalizeCategory(raw, itemName, subtype) {
  // Strip markdown bullets/badges that scrapers pick up as category labels.
  const cat = String(raw || '')
    .replace(/^[\s*#\u2022-]+/, '')
    .replace(/[\s*]+$/, '')
    .trim();
  const lower = cat.toLowerCase();
  if (/^e?\s*gift\s*card/i.test(String(itemName || ''))) return '';
  if (!cat || lower === 'menu' || lower === 'more to explore' || lower === 'mains') {
    const inferred = inferCategoryFromName(itemName, subtype);
    if (inferred) return inferred;
  }
  // A bottled drink filed under a food heading still belongs with the drinks.
  // Headings that are already drink sections keep their own label, so a taproom
  // retains its "Cider To Go" / "Beer To Go" shelves instead of one flat list.
  if (cat && categoryRole(cat, subtype) !== 'drink') {
    const n = String(itemName || '');
    if (BEVERAGE_NAME.test(n) || (PACKAGED_DRINK_FORMAT.test(n) && !DISH_TOKENS.test(n))) {
      return 'Drinks';
    }
  }
  if (CATEGORY_ALIASES[lower]) return CATEGORY_ALIASES[lower];
  for (const [key, label] of Object.entries(CATEGORY_ALIASES)) {
    if (!lower.includes(key)) continue;
    // "Tacos" and "Tacos Flour/harina" are separate shelves at different
    // prices. Folding the second into the first puts the same-sounding dish
    // on one list at two prices, which reads as a pricing error to a guest.
    if (shelfQualifiers(lower, key).length) break;
    return label;
  }
  if (cat && cat.length < 40 && !/usd|cart|checkout/i.test(cat)) {
    return titleCaseWords(cat);
  }
  const inferred = inferCategoryFromName(itemName, subtype);
  return inferred || 'Mains';
}

// Vessels that can legitimately carry a protein choice.
const PROTEIN_VESSEL =
  /\b(taco|tacos|burrito|burritos|quesadilla|quesadillas|torta|tortas|tostada|tostadas|gordita|gorditas|flauta|flautas|alambre|alambres|enchilada|enchiladas|fajita|fajitas|nachos?|bowl|plate|platter|combo|sope|huarache|mulita|wrap|salad)\b/i;

// Items that must never receive protein or topping choices.
const NO_MODIFIER_ITEM =
  /\b(water|bottle|soda|pop|juice|coffee|tea|beer|wine|cocktail|margarita|horchata|agua|refresco|smoothie|shake|gravy|tortillas?|salsa|sour cream|chips|dessert|churro|flan|cake|cookie|ice cream|gift card|deposit|merch|shirt|hat|mug)\b/i;

const FIXED_PROTEIN_NAME =
  /\b(asada|pollo|chicken|pastor|barbacoa|carnitas|chorizo|lengua|birria|camar[oó]n|shrimp|pescado|fish|veggie|vegetarian|turkey|pavo|ham|jam[oó]n|brisket|ribs?|steak|beef|pork)\b/i;

function inferModifiers(item, subtype) {
  const name = String(item.name || '');
  const lower = name.toLowerCase();
  const desc = String(item.desc || '').toLowerCase();
  const blob = `${name} ${desc}`.toLowerCase();
  const role = categoryRole(item.category || '', subtype);
  const modifiers = [];

  // Compatibility gate: drinks, desserts, retail, sides and accompaniments
  // have no valid protein or topping combinations.
  const modifiersAllowed =
    !['drink', 'dessert', 'retail', 'side'].includes(role) &&
    !NO_MODIFIER_ITEM.test(lower) &&
    !isAddonOrCondiment(item);

  if (!modifiersAllowed) return modifiers;

  const isVessel = PROTEIN_VESSEL.test(lower) || /choice of (?:meat|protein)|your choice/i.test(blob);
  const hasFixedProtein = FIXED_PROTEIN_NAME.test(lower);
  // Whole catering formats (a turkey, a ham) are not build-your-own.
  const isWholeFormat = role === 'seasonal' && !PROTEIN_VESSEL.test(lower);

  // Only emit a protein picker when the dish copy itself offers a choice
  // (or names at least two proteins). Inventing a generic asada/pastor
  // list for every taco is product fiction, not customization.
  const choiceLanguage = /choice of (?:meat|protein)|your choice|select (?:your )?(?:meat|protein)|build.?your.?own/i.test(
    blob,
  );
  if (isVessel && !hasFixedProtein && !isWholeFormat) {
    const mentioned = PROTEIN_CHOICES.filter((c) => {
      const token = c.label.split('(')[0].trim().toLowerCase();
      return blob.includes(token) || blob.includes(c.label.toLowerCase().split(' ')[0]);
    });
    const choices = choiceLanguage
      ? mentioned.length >= 2
        ? mentioned
        : PROTEIN_CHOICES.filter((c) => !/shrimp|vegetarian/i.test(c.label)).slice(0, 7)
      : mentioned.length >= 2
        ? mentioned
        : [];

    if (choices.length >= 2) {
      modifiers.push({
        id: 'protein',
        label: 'Choose Protein',
        type: 'single',
        required: true,
        choices,
      });
    }
  }

  // Toppings only remove/add what the dish copy actually mentions. Extra
  // options with invented price deltas are not emitted from silence.
  const toppingEligible =
    (isVessel || role === 'main' || role === 'starter') &&
    /served with|topped with|onion|cilantro|lettuce|sour cream|salsa|guac|cheese|pico/i.test(blob);

  if (toppingEligible) {
    const choices = TOPPING_CHOICES.filter((c) => {
      const label = c.label.toLowerCase();
      const subject = label.replace(/^(?:no|extra)\s+/, '').trim();
      return blob.includes(subject);
    });
    if (choices.length >= 2) {
      modifiers.push({
        id: 'toppings',
        label: 'Customize',
        type: 'multi',
        required: false,
        choices,
      });
    }
  }

  return modifiers;
}

function extractProteinFromName(name) {
  const lower = String(name || '').toLowerCase();
  if (/asada|steak|\bbeef\b(?!.*tongue)/i.test(lower)) return 'asada';
  if (/pollo|chicken/i.test(lower)) return 'pollo';
  if (/carnitas|\bpork\b/i.test(lower) && !/pastor/i.test(lower)) return 'carnitas';
  if (/barbacoa|pulled beef|bbq/i.test(lower)) return 'barbacoa';
  if (/al pastor|pastor/i.test(lower)) return 'al pastor';
  if (/lengua|tongue/i.test(lower)) return 'lengua';
  if (/chorizo/i.test(lower)) return 'chorizo';
  if (/camaron|shrimp/i.test(lower)) return 'camaron';
  if (/veggie|vegetarian|vegetariano/i.test(lower)) return 'veggie';
  return '';
}

const PROTEIN_LABEL_BY_KEY = {
  asada: 'Asada (Steak)',
  pollo: 'Pollo (Chicken)',
  'al pastor': 'Al Pastor',
  barbacoa: 'Barbacoa',
  chorizo: 'Chorizo',
  lengua: 'Lengua',
  carnitas: 'Carnitas',
  camaron: 'Camarón (Shrimp)',
  veggie: 'Vegetarian',
};

function inferDefaultProteinChoice(item) {
  const key = extractProteinFromName(item?.name || '');
  return key ? PROTEIN_LABEL_BY_KEY[key] || '' : '';
}

function describeMexicanItem(name, category = '') {
  const lower = String(name || '').toLowerCase();
  const cat = String(category || '').toLowerCase();
  const protein = extractProteinFromName(name);

  const proteinCopy = {
    asada: 'Carne asada seared on the plancha, chopped and piled on warm tortillas with cilantro, onion, and lime — smoky, savory, and classic.',
    pollo: 'Marinated chicken grilled until charred at the edges, served on tortillas with fresh cilantro, onion, and lime.',
    carnitas: 'Slow-braised pork carnitas crisped on the griddle, tucked into tortillas with onion, cilantro, and lime.',
    barbacoa: 'Tender shredded barbacoa beef, rich and deeply seasoned, on tortillas with fresh onion and cilantro.',
    'al pastor': 'Adobo-marinated pork al pastor with a touch of char, topped with cilantro, onion, and lime on warm tortillas.',
    lengua: 'Beef lengua simmered until buttery-tender, diced and served on tortillas with onion, cilantro, and lime.',
    chorizo: 'Spicy house chorizo crumbled hot off the griddle, loaded onto tortillas with onion, cilantro, and lime.',
    camaron: 'Seasoned shrimp sautéed with garlic and spice, on tortillas with crisp cabbage, cilantro, and lime.',
    veggie: 'Grilled peppers, beans, and cheese on warm tortillas with lettuce, tomato, and house salsa — hearty and meatless.',
  };

  if (/dorado|crisp.*taco|fried.*taco/i.test(lower)) {
    if (protein === 'pollo') {
      return 'Corn tortillas rolled around seasoned chicken and fried golden — crunchy outside, juicy inside, with lettuce and crema.';
    }
    if (protein === 'asada') {
      return 'Rolled tacos filled with carne asada, fried until crisp, topped with lettuce, queso, and crema.';
    }
    return 'Tacos rolled tight and fried until golden and crunchy, finished with lettuce, crema, and queso fresco.';
  }

  if (/taco/i.test(lower) || cat === 'tacos') {
    if (protein && proteinCopy[protein]) return proteinCopy[protein];
    return `${titleCaseWords(name.replace(/\([^)]*\)/g, '').trim())} on warm tortillas with cilantro, onion, and lime — built fresh on the line.`;
  }

  if (/burrito|mojado|wet/i.test(lower) || cat === 'burritos') {
    const base = protein && proteinCopy[protein]
      ? proteinCopy[protein].replace(/tortillas with/g, 'a flour tortilla with').replace(/on tortillas/g, 'in a flour tortilla')
      : '';
    if (/wet|mojado/i.test(lower)) {
      return base
        ? `${base.replace(/\.$/, '')}, smothered in red sauce and melted cheese.`
        : 'A large flour burrito smothered in savory red sauce and melted cheese — comfort food done right.';
    }
    if (base) return `${base.replace(/tortillas/g, 'a generous flour burrito')} with rice, beans, and cheese.`;
    return 'A flour tortilla wrapped around seasoned fillings, rice, beans, and cheese — grilled until the edges turn golden.';
  }

  if (/quesadilla/i.test(lower) || cat === 'quesadillas') {
    if (protein && proteinCopy[protein]) {
      return `Melted cheese and ${protein === 'veggie' ? 'grilled vegetables' : proteinCopy[protein].split(',')[0].toLowerCase()} pressed in a griddled tortilla until crisp and gooey.`;
    }
    return 'Melted cheese and savory filling pressed inside a griddled tortilla until crisp outside and gooey within.';
  }

  if (/tostada/i.test(lower) || cat === 'tostadas') {
    if (protein && proteinCopy[protein]) {
      return `Crisp fried tortilla flat, layered with ${protein === 'camaron' ? 'seasoned shrimp' : 'seasoned ' + protein}, lettuce, crema, and fresh toppings.`;
    }
    return 'A flat crispy tortilla topped with beans, lettuce, crema, and your choice of seasoned protein.';
  }

  if (/torta/i.test(lower) || cat === 'tortas') {
    return protein && proteinCopy[protein]
      ? `Mexican bolillo roll packed with ${protein === 'asada' ? 'carne asada' : protein}, avocado, jalapeño, lettuce, and crema.`
      : 'A toasted bolillo roll stacked with seasoned meat, avocado, lettuce, tomato, and crema — a Mexican sandwich classic.';
  }

  if (/gordita/i.test(lower) || cat === 'gorditas') {
    return 'Thick masa pocket griddled until puffy, stuffed with seasoned meat, lettuce, cheese, and salsa.';
  }

  if (/flauta/i.test(lower) || cat === 'flautas') {
    return 'Rolled corn tortillas filled with seasoned meat, fried crisp and served with lettuce, sour cream, and guacamole.';
  }

  if (/alambre/i.test(lower) || cat === 'alambres') {
    return 'Sizzling skillet of grilled meats, peppers, and onions topped with melted cheese — served with tortillas for building your own bites.';
  }

  if (/nacho/i.test(lower) || cat === 'nachos') {
    return 'Crisp tortilla chips layered with melted cheese, jalapeños, beans, and your choice of protein — finished while hot.';
  }

  if (/rice|beans|refried/i.test(lower) || cat === 'sides') {
    if (/rice/i.test(lower)) return 'Mexican rice simmered with tomato, garlic, and spices until fluffy and fragrant.';
    return 'Refried beans cooked low and slow until creamy, seasoned with garlic and a touch of spice.';
  }

  if (/horchata|agua|soda|drink/i.test(lower) || cat === 'drinks') {
    return 'Cold and refreshing — the perfect pairing for bold, spice-forward plates.';
  }

  return '';
}

// Shared "main" description for a category of same-type variants (shown once).
const VARIANT_DISH_LEAD = {
  Tacos: 'Built fresh on warm corn tortillas with cilantro, onion, and lime.',
  Quesadillas: 'Melted cheese pressed inside a griddled tortilla until crisp outside and gooey within.',
  Burritos: 'A warm flour tortilla wrapped around rice, beans, cheese, and your fillings.',
  Tostadas: 'A flat, crispy tortilla layered with beans, lettuce, crema, and fresh toppings.',
  Tortas: 'A toasted bolillo roll stacked with avocado, lettuce, tomato, and crema.',
  Flautas: 'Rolled corn tortillas fried crisp, served with lettuce, sour cream, and guacamole.',
  Gorditas: 'Thick masa pockets griddled until puffy and stuffed to order.',
  Sopes: 'Hand-formed masa cakes topped with beans, lettuce, crema, and cheese.',
  Alambres: 'A sizzling skillet of grilled meats, peppers, and onions under melted cheese.',
  Nachos: 'Crisp tortilla chips under melted cheese, jalapeños, and beans.',
};

// Short protein "side" descriptions — the distinguishing detail per variant.
const VARIANT_PROTEIN_DETAIL = {
  asada: 'carne asada — smoky grilled steak',
  pollo: 'grilled marinated chicken, charred at the edges',
  carnitas: 'slow-braised pork, crisped on the griddle',
  barbacoa: 'tender, richly seasoned shredded beef',
  'al pastor': 'adobo-marinated pork with a touch of char',
  lengua: 'buttery-tender beef lengua',
  chorizo: 'spicy house chorizo',
  camaron: 'garlic-seasoned shrimp with a little heat',
  veggie: 'grilled peppers, beans, and cheese — meatless',
};

// Generic size/style modifiers that would otherwise become terse side copy.
const VARIANT_GENERIC_DETAIL = {
  regular: 'the classic, just as it comes',
  classic: 'the classic, just as it comes',
  original: 'the classic, just as it comes',
  special: 'loaded with extra fixings',
  especial: 'loaded with extra fixings',
  super: 'loaded with extra fixings',
  supreme: 'loaded with extra fixings',
  deluxe: 'loaded with extra fixings',
  grande: 'a larger portion',
  large: 'a larger portion',
  jumbo: 'a larger portion',
  chica: 'a smaller portion',
  chico: 'a smaller portion',
  small: 'a smaller portion',
  mini: 'a smaller portion',
  combo: 'served as a combo plate',
  combination: 'served as a combo plate',
  single: 'à la carte, on its own',
  only: 'à la carte, on its own',
};

const VARIANT_JUNK_WORDS = new Set([
  'plain', 'the', 'a', 'of', 'with', 'and', 'n', 'extra', 'side', 'order', 'style',
]);

function capitalizeFirst(text) {
  const s = String(text || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * For same-type variant items (e.g. quesadillas by protein), split copy into a
 * shared "lead" (the base dish, shown once per category) and a short "detail"
 * (the distinguishing protein/style, shown per item). Returns null when the
 * item's category isn't a known variant group.
 */
function menuVariantParts(item) {
  const name = String(item && item.name ? item.name : '');
  const category = String(item && item.category ? item.category : '');
  const lead = VARIANT_DISH_LEAD[category];
  if (!lead) return null;

  const lower = name.toLowerCase();
  const protein = extractProteinFromName(name);
  const proteinBase = protein && VARIANT_PROTEIN_DETAIL[protein]
    ? VARIANT_PROTEIN_DETAIL[protein].split('—')[0].trim()
    : '';

  let detail = '';
  if (/dorado|crisp|fried/.test(lower)) {
    detail = 'rolled and fried golden and crunchy';
    if (proteinBase) detail += ` with ${proteinBase}`;
  } else if (/wet|mojado/.test(lower)) {
    detail = 'smothered in red sauce and extra melted cheese';
    if (proteinBase) detail += `, filled with ${proteinBase}`;
  } else if (protein && VARIANT_PROTEIN_DETAIL[protein]) {
    detail = VARIANT_PROTEIN_DETAIL[protein];
  } else {
    const singular = category.replace(/s$/i, '');
    const clean = name
      .replace(/\([^)]*\)/g, '')
      .replace(new RegExp(`\\b${singular}s?\\b`, 'ig'), '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const key = clean.toLowerCase();
    if (VARIANT_GENERIC_DETAIL[key]) {
      detail = VARIANT_GENERIC_DETAIL[key];
    } else {
      const words = key
        .split(/\s+/)
        .filter(Boolean)
        .filter((w) => !VARIANT_JUNK_WORDS.has(w));
      // Skip meaningless leftovers ("regular", "only") so the item keeps its
      // full description instead of a terse, unhelpful side line.
      if (!words.length || words.join('').length < 3) return null;
      detail = titleCaseWords(words.join(' '));
    }
  }

  if (!detail) return null;
  return { lead, detail };
}

function describeMenuItem(item, subtype = 'default') {
  const name = item.name || '';
  const category = item.category || '';
  const lower = name.toLowerCase();

  if (subtype === 'mexican' || /taqueria|taco|mexican|caporal/i.test(subtype)) {
    const mex = describeMexicanItem(name, category);
    if (mex) return mex;
  }

  if (/coffee|espresso|latte|cappuccino|americano|pour/i.test(lower)) {
    return `Specialty coffee prepared with care — balanced extraction and a clean, aromatic cup.`;
  }
  if (/burger|brisket|smoke/i.test(lower)) {
    return `Slow-crafted with attention to seasoning — rich, savory, and deeply satisfying.`;
  }
  if (/salad|bowl/i.test(lower)) {
    return `Composed with fresh produce and bright dressings — light, crisp, and full of texture.`;
  }

  const clean = titleCaseWords(name.replace(/\([^)]*\)/g, '').trim());
  return `${clean} — prepared fresh with quality ingredients and the care you'd expect from ${category || 'our kitchen'}.`;
}

// Long scraped names are usually "Dish, ingredient, ingredient…". Split the
// dish off the ingredient list instead of discarding the item entirely.
function splitLongItemName(name) {
  const n = String(name || '').trim();
  if (/\$/.test(n)) return { name: n, desc: '' };

  // "Sweet Tea (20oz) Tea steeped in-house." — a size qualifier followed by a
  // full sentence means the description was concatenated onto the name.
  const parenSentence = n.match(/^(.{3,44}\))\s+([A-Z].{12,})$/);
  if (parenSentence) return { name: parenSentence[1].trim(), desc: parenSentence[2].trim() };

  // "Kids Mac & Cheese Kids portion of our creamy white sauce…"
  const sentenceTail = n.match(/^(.{3,42}?)\s+((?:[A-Z][a-z]+|Made|Served|Topped|Our)\s+\w+\s+of\s+.{6,})$/);
  if (sentenceTail && sentenceTail[1].split(/\s+/).length <= 5) {
    return { name: sentenceTail[1].trim(), desc: sentenceTail[2].trim() };
  }

  if (n.length <= 60) return { name: n, desc: '' };
  const separators = [/,\s+/, /\s+topped with\s+/i, /\s+served with\s+/i, /\s+with\s+/i, /\s+[-–—]\s+/];
  for (const sep of separators) {
    const idx = n.search(sep);
    if (idx < 0) continue;
    const head = n.slice(0, idx).trim();
    const tail = n.slice(idx).replace(/^[,\s-–—]+/, '').trim();
    if (head.length >= 3 && head.length <= 42 && head.split(/\s+/).length <= 5) {
      return { name: head, desc: tail };
    }
  }
  return { name: n, desc: '' };
}

// Bulk/by-volume formats belong on the menu but never in a specialty rail.
const BULK_FORMAT = /\b\d+\s*(?:oz|ounce|lb|lbs|pound|qt|quart|pint|gallon|liter|litre|ct|count|pack|pc|pcs|piece)\b/i;

function medianPrice(items) {
  const prices = (items || [])
    .map((i) => priceValue(i.price))
    .filter((p) => p > 0)
    .sort((a, b) => a - b);
  if (!prices.length) return 0;
  return prices[Math.floor(prices.length / 2)];
}

function normalizeMenuItems(items, options = {}) {
  const subtype = options.subtype || 'default';
  const cleaned = [];
  let pendingDesc = '';
  const median = medianPrice(items);

  for (const raw of items || []) {
    const original = stripMenuCode(String(raw.name || '').trim());
    const split = splitLongItemName(original);
    const name = split.name;
    if (
      !name ||
      isDescriptionAsName(name) ||
      /^(?:(?:buy|purchase)\s+)?e?\s*gift\s*cards?\b/i.test(name)
    ) {
      if (name && isDescriptionAsName(name)) pendingDesc = name;
      continue;
    }
    if (isNonDishRow(name)) continue;
    const category = normalizeCategory(raw.category, name, subtype);
    if (!category) continue;
    // A row whose name is just its own heading is a section label, not a dish.
    if (name.toLowerCase() === category.toLowerCase()) continue;
    if (
      name.split(/\s+/).length === 1 &&
      /^(?:chicken|beef|pork|seafood|shrimp|fish|lamb|duck|tofu|vegetarian|vegan|rice|noodles?|sides?|drinks?|extras?)$/i.test(
        name,
      )
    ) {
      continue;
    }
    // Add-on rows the source filed under a food heading belong with the extras,
    // so a Mains section isn't padded with grilled onions and gravy. Guarded by
    // price so a roaster's 12oz retail bags aren't demoted.
    let resolvedCategory = category;
    const itemPrice = priceValue(raw.price);
    const looksLikeAddon = isAddonOrCondiment({ name, category });
    // Explicit "Side X" / "Add X" / "Extra X" rows always belong with extras,
    // even when the whole scrape is priced the same and the median guard fails.
    if (MODIFIER_ROW_NAME.test(name) || TOPPING_ONLY.test(name)) {
      resolvedCategory = 'Sides & Extras';
    } else if (
      ['main', 'starter', 'breakfast', 'seasonal'].includes(categoryRole(category, subtype)) &&
      looksLikeAddon &&
      median > 0 &&
      itemPrice > 0 &&
      itemPrice < median * 0.4
    ) {
      resolvedCategory = 'Sides & Extras';
    }
    // A drinks row has to name a drink; bare supplier names are shelf headings.
    if (
      categoryRole(category, subtype) === 'drink' &&
      name.split(/\s+/).length <= 2 &&
      !BEVERAGE_NAME.test(name) &&
      !/coffee|espresso|latte|tea|cocoa|juice|milk/i.test(name)
    ) {
      continue;
    }
    const desc = String(raw.desc || '').trim() || split.desc || pendingDesc;
    pendingDesc = '';
    // A misaligned scrape price is worse than no price: drop the value rather
    // than advertise a $139 water bottle.
    const priceOk = isPlausibleItemPrice(name, raw.price, median);
    const sourceModifiers =
      Array.isArray(raw.modifiers) && raw.modifiers.length ? raw.modifiers : null;
    const inferredModifiers = sourceModifiers
      ? []
      : inferModifiers({ ...raw, name, category: resolvedCategory, desc }, subtype);
    const item = {
      ...raw,
      name,
      category: resolvedCategory,
      price: priceOk ? raw.price : '',
      price_suspect: !priceOk,
      desc: split.desc || (desc && !isDescriptionAsName(desc) ? desc : ''),
      modifiers: sourceModifiers || inferredModifiers,
      modifier_source: sourceModifiers
        ? raw.modifier_source || 'source'
        : inferredModifiers.length
          ? 'inferred'
          : '',
    };
    cleaned.push(item);
  }
  return mergeDuplicateRows(cleaned);
}

/**
 * One dish, one row.
 *
 * Stripping the order code off "C6. General Tso's Chicken" leaves it identical
 * to the a-la-carte row, so the dish rendered twice at $11.59 and $10.49 with
 * nothing on the page to explain the difference — a guest comparing the site
 * with the printed menu just sees a wrong price. The same dish offered at more
 * than one price is a single row stating the span.
 */
function mergeDuplicateRows(items) {
  const out = [];
  const first = new Map();
  for (const item of items) {
    const key = `${String(item.category || '').toLowerCase()}|${item.name.toLowerCase()}`;
    const seen = first.get(key);
    if (!seen) {
      first.set(key, item);
      out.push(item);
      continue;
    }
    const prices = [...new Set([...parsePriceTokens(seen.price), ...parsePriceTokens(item.price)])];
    if (prices.length) {
      seen.price = String(Math.min(...prices));
    } else if (!seen.price && item.price) {
      seen.price = item.price;
    }
    if (!seen.desc && item.desc) seen.desc = item.desc;
    if (!seen.image && item.image) seen.image = item.image;
  }
  return out;
}

function groupByCategory(items) {
  const map = {};
  for (const item of items) {
    const cat = item.category || 'Mains';
    if (!map[cat]) map[cat] = [];
    map[cat].push(item);
  }
  return map;
}

function sortCategoryEntries(byCategory, subtype = 'default', categoryOrder = null, options = {}) {
  const order =
    Array.isArray(categoryOrder) && categoryOrder.length
      ? categoryOrder
      : subtype === 'mexican'
        ? MEXICAN_CATEGORY_ORDER
        : DEFAULT_CATEGORY_ORDER;

  // Semantic role decides the coarse position so an unlisted "Mains" never
  // sorts behind a listed "Sides"; the niche order only breaks ties inside a role.
  // Beverage-led venues (taprooms, breweries) put drinks ahead of food.
  const beverageLed = Boolean(options.beverageLed);
  const lead = SUBTYPE_LEAD_CATEGORY[subtype];
  const withinRole = (cat) => {
    // The venue's defining category leads its role, ahead of catch-all labels.
    if (lead && lead.test(cat)) return -1;
    if (/^(?:mains?|menu|more to explore|other|misc)$/i.test(cat)) return order.length + 1;
    const lower = cat.toLowerCase();
    const idx = order.findIndex((entry) => entry.toLowerCase() === lower);
    if (idx >= 0) return idx;
    // A kept sub-shelf ("Tacos Flour/Harina") belongs beside its parent shelf,
    // not dumped after every other section.
    let parent = -1;
    order.forEach((entry, i) => {
      if (lower.includes(entry.toLowerCase())) parent = Math.max(parent, i);
    });
    return parent >= 0 ? parent + 0.5 : order.length;
  };
  const roleRank = (cat) => {
    const role = categoryRole(cat, subtype);
    if (beverageLed && role === 'drink') return -1;
    return CATEGORY_ROLE_RANK[role] ?? CATEGORY_ROLE_RANK.main;
  };

  return Object.entries(byCategory).sort(([a, itemsA], [b, itemsB]) => {
    const ra = roleRank(a);
    const rb = roleRank(b);
    if (ra !== rb) return ra - rb;
    const oa = withinRole(a);
    const ob = withinRole(b);
    if (oa !== ob) return oa - ob;
    // Richer categories lead within the same role and tier.
    const sizeDelta = (itemsB?.length || 0) - (itemsA?.length || 0);
    if (sizeDelta !== 0) return sizeDelta;
    return a.localeCompare(b);
  });
}

// ── Featured / homepage item ranking ─────────────────────
const NON_FEATURE_CATEGORIES = new Set([
  'sides', 'side', 'drinks', 'drink', 'beverages', 'desserts', 'dessert',
  'extras', 'extra', 'add-ons', 'addons', 'add ons', 'modifiers', 'modifier',
  'toppings', 'topping', 'condiments', 'merchandise', 'subscriptions',
  'brewing gear', 'gift cards', 'gift card',
]);

const DISH_TOKENS =
  /\b(taco|tacos|burrito|burritos|quesadilla|torta|tostada|gordita|flauta|alambre|enchilada|fajita|tamale|nachos?|plate|combo|bowl|salad|soup|pizza|pie|burger|brisket|ribs?|pulled|sandwich|wrap|croissant|bagel|pastry|pastries|latte|cappuccino|espresso|pour[\s-]?over|mocha|cold\s*brew|biscuit|pho|vermicelli|medallion|egg|eggs|omelet|omelette|pancake|pancakes|waffle|waffles|toast|gyro|hash|bacon|sausage|benedict|french\s*toast|grits|home\s*fries|muffin|bagel)\b/i;

const TOPPING_ONLY =
  /^(?:only\s+)?(?:\d+\s+)?(?:extra\s+)?(?:jalape[nñ]os?|onions?|cilantro|lettuce|sour\s*cream|cheese|salsa|guacamole|guac|pico|crema|radish(?:es)?|lime|cabbage|hot\s*sauce)(?:\s*(?:&|and|,)\s*(?:jalape[nñ]os?|onions?|cilantro|lettuce|sour\s*cream|cheese|salsa|guacamole|guac|pico|crema))?$/i;

const ADDON_NAME =
  /^(?:only|extra|add(?:\s+on)?|no)\b|\bonly$|^\d+\s+(?:jalape|onion|salsa|cheese|guac)|chips?\s*(?:&|and)\s*salsa|^\d+oz\b|cup of salsa|side of /i;

const JUNK_FEATURE_NAME =
  /view preferences|free shipping|gift\s*card|subscribe|^\[|merchandise|shipping on orders|diet coke|coke zero|coca[\s-]?cola|\bpepsi\b|\bsprite\b|dr\.?\s*pepper|bottled water|pint glass|root beer|huckleberry \d+oz/i;

// Storefront noise that reaches the menu scrape: stock badges, promo lines,
// and non-food retail sold alongside the food.
const UNAVAILABLE_NAME = /\b(?:out of stock|sold out|unavailable|coming soon|86'?ed)\b/i;

const PROMO_TEXT_NAME =
  /\boffer valid|qualifying orders?|limited time|while supplies last|terms apply|minimum purchase|save \$?\d|% off\b/i;

const NON_FOOD_RETAIL_NAME =
  /\b(?:booster pack|booster box|tcg|trading card|lorcana|dungeons\s*&?\s*dragons|magic:? the gathering|pok[eé]mon|board game|playmat|dice set|puzzle|figurine|sticker|poster|keychain|tote bag|t-?shirt|hoodie|beanie|glassware|growler|koozie)\b/i;

// Add-on rows exported by ordering platforms ("Side Cilantro", "Add Bacon").
const MODIFIER_ROW_NAME = /^(?:side|add|sub|substitute|extra|w\/)\s+\S/i;

function isNonFeatureCategory(category) {
  return NON_FEATURE_CATEGORIES.has(String(category || '').toLowerCase().trim());
}

function isAddonOrCondiment(item) {
  const name = String(item?.name || '').trim();
  if (!name) return true;
  if (ADDON_NAME.test(name)) return true;
  if (UNAVAILABLE_NAME.test(name)) return true;
  if (PROMO_TEXT_NAME.test(name)) return true;
  if (NON_FOOD_RETAIL_NAME.test(name)) return true;
  if (MODIFIER_ROW_NAME.test(name)) return true;
  if (/\b(?:pint|quart|growler|six[\s-]?pack|4[\s-]?pack|case)\b/i.test(name) && !DISH_TOKENS.test(name)) return true;
  if (BULK_FORMAT.test(name) && !DISH_TOKENS.test(name)) return true;
  if (/^(?:gravy|sauce|dressing|salsa|crema|butter|syrup|broth|relleno)\b/i.test(name) && BULK_FORMAT.test(name)) {
    return true;
  }
  if (TOPPING_ONLY.test(name)) return true;
  if (JUNK_FEATURE_NAME.test(name)) return true;
  if (isNonFeatureCategory(item.category) && !DISH_TOKENS.test(name)) return true;
  if (
    /jalape[nñ]o|onion|cilantro|salsa|guacamole|sour\s*cream/i.test(name) &&
    !DISH_TOKENS.test(name) &&
    name.split(/\s+/).length <= 5
  ) {
    return true;
  }
  // Soft drinks / packaged retail without a food dish token
  if (
    /\b(coke|soda|cola|lager|ipa|stout|ale|root beer|\d+oz\s+(?:can|bottle)|can|bottle)\b/i.test(name) &&
    !DISH_TOKENS.test(name) &&
    !/taco|burrito|plate|burger|sandwich|coffee|latte|espresso|bbq|brisket/i.test(name)
  ) {
    return true;
  }
  return false;
}

// Is this row a drink? Used to keep beverage-led venues (taprooms, breweries,
// cafes, juice bars) from being scored as though they have no menu at all.
function looksLikeBeverage(item, subtype = 'default') {
  const name = String(item?.name || '').trim();
  if (!name) return false;
  if (BEVERAGE_NAME.test(name) || DRAFT_DRINK_FORMAT.test(name)) return true;
  if (PACKAGED_DRINK_FORMAT.test(name) && !DISH_TOKENS.test(name)) return true;
  if (HOT_DRINK_NAME.test(name)) return true;
  return categoryRole(item?.category, subtype) === 'drink';
}

/**
 * A sellable line on the menu. Broader than "is a dish": `isAddonOrCondiment`
 * deliberately rejects drinks because they rarely make good homepage features,
 * but for a brewery or taproom the drinks list *is* the menu. Judging whether a
 * menu exists at all has to count them.
 */
function isMenuOffering(item, subtype = 'default') {
  const name = String(item?.name || '').trim();
  if (!name || isDescriptionAsName(name) || isNonDishRow(name)) return false;
  if (UNAVAILABLE_NAME.test(name) || PROMO_TEXT_NAME.test(name)) return false;
  if (NON_FOOD_RETAIL_NAME.test(name)) return false;
  if (MODIFIER_ROW_NAME.test(name) || TOPPING_ONLY.test(name) || ADDON_NAME.test(name)) return false;
  if (looksLikeBeverage(item, subtype)) return true;
  return !isAddonOrCondiment(item);
}

/**
 * Score how suitable an item is to headline the homepage.
 * Returns -Infinity for hard excludes (still OK on the full menu).
 */
function scoreFeatureableItem(item, ctx = {}) {
  const name = String(item?.name || '').trim();
  if (!name || isDescriptionAsName(name)) return -Infinity;
  if (isNonDishRow(name)) return -Infinity;
  // A taproom headlines its beer. Everywhere else drinks stay off the homepage.
  const beverage = looksLikeBeverage(item, ctx.subtype || 'default');
  const featureableDrink = Boolean(ctx.beverageLed) && beverage && isMenuOffering(item, ctx.subtype);
  if (!featureableDrink && isAddonOrCondiment(item)) return -Infinity;
  if (!featureableDrink && isNonFeatureCategory(item.category) && !DISH_TOKENS.test(name)) {
    return -Infinity;
  }

  let score = 0;
  if (DISH_TOKENS.test(name)) score += 35;
  // Without this a beverage-led venue can never clear MIN_FEATURE_SCORE, since
  // every drink signal below is a penalty.
  if (featureableDrink) score += 45;
  const protein = extractProteinFromName(name);
  if (protein) score += 15;

  // The source site's own "featured/popular" labels are the strongest
  // available signal for what this specific venue is known for.
  const hints = Array.isArray(ctx.signatureHints) ? ctx.signatureHints : [];
  if (hints.length) {
    const lowerName = name.toLowerCase();
    const matched = hints.some((hint) => {
      const h = String(hint || '').toLowerCase().trim();
      if (h.length < 3) return false;
      if (lowerName.includes(h) || h.includes(lowerName)) return true;
      const tokens = h.split(/\s+/).filter((t) => t.length > 3);
      return tokens.length > 0 && tokens.every((t) => lowerName.includes(t));
    });
    if (matched) score += 60;
  }

  const role = categoryRole(item.category || '', ctx.subtype || 'default');
  if (role === 'signature') score += 26;
  else if (role === 'main' || role === 'breakfast') score += 18;
  else if (role === 'starter') score += 10;
  else if (role === 'seasonal') score -= 12; // catering formats aren't everyday specialties
  else if (role === 'drink') score += featureableDrink ? 18 : -30;
  else if (role === 'side' || role === 'dessert' || role === 'retail') score -= 30;
  else score += 4;

  const price = priceValue(item.price);
  const median = ctx.medianPrice || 0;
  if (price > 0 && median > 0) {
    if (price >= median * 0.7 && price <= median * 1.8) score += 12;
    else if (price < median * 0.45) score -= 18;
    else if (price > median * 2.5) score += 4;
  } else if (price >= 3.5) {
    score += 8;
  } else if (price > 0 && price < 2.5) {
    score -= 15;
  }

  if (item.image || item.img) score += 10;
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words.length <= 7) score += 6;
  if (words.length === 1 && !DISH_TOKENS.test(name)) score -= 10;

  const desc = String(item.desc || '').trim();
  if (desc.length > 24) score += 5;

  // Never headline pizza on a seafood venue, even if invent slipped through.
  if (
    (ctx.subtype || '') === 'seafood' &&
    /\bpizza\b|calzone|stromboli|margherita/i.test(`${name} ${item.category || ''}`)
  ) {
    return -Infinity;
  }
  if (
    (ctx.subtype || '') === 'seafood' &&
    /fish|shrimp|perch|walleye|smelt|clam|cod|basket|scallop/i.test(name)
  ) {
    score += 28;
  }

  return score;
}

// Below this an item is plausible on the menu but not worth headlining.
// Roughly: it needs a dish signal plus a supporting category or price signal.
const MIN_FEATURE_SCORE = 40;

function medianOf(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Select a diverse, featureable set of menu items for homepage highlights.
 */
function selectFeaturedItems(items, limit = 4, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const prices = list.map((i) => priceValue(i.price)).filter((p) => p > 0);
  const ctx = { medianPrice: medianOf(prices), ...(options.ctx || {}) };

  const ranked = list
    .map((item) => ({ item, score: scoreFeatureableItem(item, ctx) }))
    .filter((r) => r.score >= MIN_FEATURE_SCORE)
    .sort((a, b) => b.score - a.score);

  const picked = [];
  const usedCats = new Map();
  const usedProteins = new Set();
  const usedFamilies = new Set();

  function dishFamily(name) {
    const m = String(name).toLowerCase().match(DISH_TOKENS);
    return m ? m[1] : 'other';
  }

  for (const { item } of ranked) {
    if (picked.length >= limit) break;
    const cat = item.category || 'Mains';
    const catCount = usedCats.get(cat) || 0;
    if (catCount >= 2) continue;
    const protein = extractProteinFromName(item.name);
    if (protein && usedProteins.has(protein) && ranked.length > limit * 2) continue;
    const family = dishFamily(item.name);
    if (family !== 'other' && usedFamilies.has(family) && usedFamilies.size < limit && ranked.length > limit * 2) {
      continue;
    }
    picked.push(item);
    usedCats.set(cat, catCount + 1);
    if (protein) usedProteins.add(protein);
    usedFamilies.add(family);
  }

  if (picked.length < Math.min(limit, ranked.length)) {
    for (const { item } of ranked) {
      if (picked.length >= limit) break;
      if (!picked.includes(item)) picked.push(item);
    }
  }

  return picked;
}

/**
 * Judge whether a scrape actually captured the menu.
 *
 * Ordering platforms frequently expose only their modifier/add-on rows, which
 * parse cleanly but describe no dishes. Rendering those as "the menu" produces
 * a page of $2 condiments, so callers degrade to menu boards or a CTA instead.
 */
function assessMenuConfidence(items, subtype = 'default') {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return {
      level: 'none',
      dishRatio: 0,
      addonRatio: 1,
      medianPrice: 0,
      itemCount: 0,
      dishCount: 0,
      offeringCount: 0,
      beverageCount: 0,
      beverageLed: false,
    };
  }

  const dishes = list.filter((i) => !isAddonOrCondiment(i));
  const offerings = list.filter((i) => isMenuOffering(i, subtype));
  const beverages = offerings.filter((i) => looksLikeBeverage(i, subtype));
  const dishRatio = dishes.length / list.length;
  const prices = offerings.map((i) => priceValue(i.price)).filter((p) => p > 0);
  const median = medianOf(prices);
  const namedDishes = dishes.filter((i) => DISH_TOKENS.test(String(i.name || ''))).length;
  // A brewery's beer list is its menu. Once drinks dominate the sellable rows,
  // the dish-oriented heuristics below stop describing this venue.
  const beverageLed = beverages.length >= 3 && beverages.length >= offerings.length * 0.6;

  // Absolute offering count matters more than ratio: a real menu stays real
  // even when the scrape also captured a long tail of condiment rows.
  let level = 'high';
  if (offerings.length < 3) level = 'none';
  else if (!beverageLed && median > 0 && median < 3.5 && namedDishes < 3) level = 'low';
  else if (!beverageLed && dishRatio < 0.25 && dishes.length < 5) level = 'low';
  else if (offerings.length < 5) level = 'medium';

  return {
    level,
    dishRatio: Number(dishRatio.toFixed(2)),
    addonRatio: Number((1 - dishRatio).toFixed(2)),
    medianPrice: median,
    itemCount: list.length,
    dishCount: dishes.length,
    offeringCount: offerings.length,
    beverageCount: beverages.length,
    beverageLed,
  };
}

const CATCH_ALL_CATEGORY = /^(?:mains?|menu|more to explore|entrees?|food|all items?|other|misc)$/i;

const PROTEIN_BUCKETS = [
  { label: 'Seafood', re: /\b(shrimp|prawn|crab|lobster|scallop|squid|calamari|fish|salmon|tilapia|cod|tuna|seafood|clam|mussel|oyster)\b/i },
  { label: 'Chicken', re: /\b(chicken|poultry|pollo|hen)\b/i },
  { label: 'Beef', re: /\b(beef|steak|brisket|sirloin|ribeye|carne|asada|oxtail)\b/i },
  { label: 'Pork', re: /\b(pork|bacon|ham|sausage|carnitas|chorizo|spare rib|char siu)\b/i },
  { label: 'Duck & Lamb', re: /\b(duck|lamb|goat|birria)\b/i },
  { label: 'Vegetarian', re: /\b(tofu|vegetable|vegetarian|veggie|vegan|broccoli|eggplant|mushroom|mixed veg)\b/i },
  { label: 'Rice', re: /\b(fried rice|rice plate|steamed rice|risotto|arroz)\b/i },
  { label: 'Noodles', re: /\b(lo mein|chow mein|noodle|vermicelli|ramen|udon|pho|pad thai)\b/i },
];

/**
 * Break a catch-all category that swallowed the whole menu into readable
 * sections. Only applied when the split is clearly better than the original:
 * several buckets, each with enough items to stand as a section.
 */
function splitOversizedCategory(byCategory, subtype) {
  const MIN_TO_SPLIT = 13;
  for (const [cat, items] of Object.entries(byCategory)) {
    if (!CATCH_ALL_CATEGORY.test(cat) || items.length < MIN_TO_SPLIT) continue;

    const buckets = new Map();
    const leftovers = [];
    for (const item of items) {
      const name = String(item.name || '');
      // Format wins over protein: a noodle dish is a noodle dish.
      const format = PROTEIN_BUCKETS.slice(6).find((b) => b.re.test(name));
      const protein = PROTEIN_BUCKETS.slice(0, 6).find((b) => b.re.test(name));
      const bucket = format || protein;
      if (!bucket) {
        leftovers.push(item);
        continue;
      }
      if (!buckets.has(bucket.label)) buckets.set(bucket.label, []);
      buckets.get(bucket.label).push(item);
    }

    const solid = [...buckets.entries()].filter(([, list]) => list.length >= 2);
    if (solid.length < 3) continue;

    delete byCategory[cat];
    for (const [label, list] of solid) {
      byCategory[label] = (byCategory[label] || []).concat(list.map((i) => ({ ...i, category: label })));
    }
    const thin = [...buckets.entries()].filter(([, list]) => list.length < 2).flatMap(([, list]) => list);
    const rest = leftovers.concat(thin);
    if (rest.length) {
      byCategory[cat] = rest;
    }
  }
  return byCategory;
}

// "Mains" reads wrong on a roaster or bakery; give the catch-all a label that
// matches what the venue actually sells.
const SUBTYPE_CATCHALL_LABEL = {
  coffee: 'Coffee & Goods',
  bakery: 'From the Bakery',
  bbq: 'From the Smoker',
  pizza: 'Pizzas',
  brewery: 'Kitchen',
};

function relabelCatchAll(byCategory, subtype) {
  const label = SUBTYPE_CATCHALL_LABEL[subtype];
  if (!label) return byCategory;
  for (const cat of Object.keys(byCategory)) {
    if (!/^(?:mains?|menu|food|all items?)$/i.test(cat)) continue;
    if (byCategory[label]) continue;
    byCategory[label] = byCategory[cat].map((i) => ({ ...i, category: label }));
    delete byCategory[cat];
  }
  return byCategory;
}

// "Sides", "Extras" and "Sides & Extras" are the same shelf under three names.
// The scrape supplies one label and the add-on rule assigns another, so a menu
// ended up with two adjacent side sections. Toppings and sauces are left alone:
// on a pizza menu those are choices, not a section.
const SIDE_SHELF_LABEL = /^(?:sides?|extras?|sides?\s*(?:&|and)\s*(?:extras?|more))$/i;

function mergeSideShelves(byCategory) {
  const shelves = Object.keys(byCategory).filter((cat) => SIDE_SHELF_LABEL.test(cat.trim()));
  if (shelves.length < 2) return byCategory;
  // Keep whichever label the menu leaned on most.
  const keep = shelves.reduce((a, b) => (byCategory[b].length > byCategory[a].length ? b : a));
  for (const cat of shelves) {
    if (cat === keep) continue;
    byCategory[keep] = byCategory[keep].concat(
      byCategory[cat].map((item) => ({ ...item, category: keep })),
    );
    delete byCategory[cat];
  }
  return byCategory;
}

function organizeMenuSections(sections, options = {}) {
  const subtype = options.subtype || 'default';
  const categoryOrder = options.categoryOrder || null;
  const flat = [];
  const sectionImages = {};
  for (const section of sections || []) {
    const rawCat = section.category || '';
    if (/why use|order with|grubhub|doordash|ubereats|allmenus|hubbiz|tripadvisor|yelp|sign up|log in|powered by/i.test(rawCat)) {
      for (const item of section.items || []) {
        flat.push({ ...item, category: item.category || 'Mains' });
      }
      continue;
    }
    const cat = rawCat;
    if (cat && section.image) sectionImages[cat] = section.image;
    for (const item of section.items || []) {
      flat.push({ ...item, category: section.category || item.category });
    }
  }
  const normalized = normalizeMenuItems(flat, { subtype });
  const byCategory = mergeSideShelves(
    relabelCatchAll(splitOversizedCategory(groupByCategory(normalized), subtype), subtype),
  );
  const confidence = assessMenuConfidence(normalized, subtype);
  const sorted = sortCategoryEntries(byCategory, subtype, categoryOrder, {
    beverageLed: confidence.beverageLed,
  });

  function resolveSectionImage(category, items) {
    if (sectionImages[category]) return sectionImages[category];
    // Fuzzy: "Tacos" matches stored "Tacos" after relabel
    const catL = String(category || '').toLowerCase();
    for (const [key, url] of Object.entries(sectionImages)) {
      if (key.toLowerCase() === catL || key.toLowerCase().includes(catL) || catL.includes(key.toLowerCase())) {
        return url;
      }
    }
    const withImage = (items || []).find((i) => i.image && i.image_source !== 'category');
    if (withImage) return withImage.image;
    const any = (items || []).find((i) => i.image);
    return any ? any.image : '';
  }

  return {
    confidence,
    size: classifyMenuSize(normalized.length),
    itemCount: normalized.length,
    categoryCount: sorted.length,
    categories: sorted.map(([category, items]) => ({
      category,
      items,
      image: resolveSectionImage(category, items),
    })),
    allItems: sorted.flatMap(([, items]) => items),
    categoryImages: sectionImages,
  };
}

module.exports = {
  classifyMenuSize,
  normalizeMenuItems,
  normalizeCategory,
  inferModifiers,
  inferCategoryFromName,
  groupByCategory,
  sortCategoryEntries,
  organizeMenuSections,
  isDescriptionAsName,
  describeMenuItem,
  describeMexicanItem,
  menuVariantParts,
  capitalizeFirst,
  extractProteinFromName,
  inferDefaultProteinChoice,
  scoreFeatureableItem,
  selectFeaturedItems,
  isAddonOrCondiment,
  isMenuOffering,
  looksLikeBeverage,
  categoryRole,
  categoryRoleRank,
  splitLongItemName,
  assessMenuConfidence,
  isNonDishRow,
  isPlausibleItemPrice,
  parsePriceTokens,
  priceValue,
  CATEGORY_ROLE_RANK,
  MEXICAN_CATEGORY_ORDER,
  DEFAULT_CATEGORY_ORDER,
};
