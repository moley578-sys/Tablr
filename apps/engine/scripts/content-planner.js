/**
 * Content planner — venue-fact normalization + slot-specific copy.
 *
 * Generates distinct copy for hero eyebrow/lead, about heading/lead, menu intro,
 * and metadata so the same stale USP never repeats across the first viewport.
 * Evidence priority: extracted story → menu signals → location facts → seeded banks.
 */

function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || 'restaurant');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function sanitize(text) {
  let t = String(text || '').trim();
  t = t.replace(/^URL Source:\s*https?:\/\/\S+\s*/i, '');
  t = t.replace(/^(?:Title|Markdown Content|Description|Warning):\s*/i, '');
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  t = t.replace(/<Base64-Image-Removed>/gi, '');
  t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
  t = t.replace(/#{1,6}\s*/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

function isWeakCopy(text, businessName = '') {
  const t = sanitize(text);
  if (!t || t.length < 18) return true;
  if (/^Welcome to .+\.?$/i.test(t)) return true;
  if (/URL Source:|Server Error|OrderCounter|Internal Server Error|Target URL returned error/i.test(t)) return true;
  if (/performing security verification|just a moment|checking your browser|cloudflare/i.test(t)) return true;
  if (/cookie consent|manage consent|gdpr|accept deny/i.test(t)) return true;
  if (/contact-free delivery|^\s*Q\)/i.test(t)) return true;
  if (/offered in a|no-frills|counter service|yelp\.com|tripadvisor|grubhub|doordash/i.test(t)) return true;
  // Page titles / platform chrome masquerading as USP
  if (/^(?:home|menu|about|contact|order|homepage)\s*[-–|]/i.test(t)) return true;
  if (/\|\s*(?:toast|toast tab|square|square online|chownow|olo|spoton|grand rapids\b)/i.test(t)) return true;
  if (/location and ordering hours|ordering hours|hours & location/i.test(t)) return true;
  if (/^[\w\s&'.-]{2,40}\s+(?:location|hours|menu|order online)\b/i.test(t)) return true;
  // Name-only / title-only marketing lines
  if (/^[A-Z][\w\s&'.-]{2,40}\|\s*[A-Z]/i.test(t) && t.length < 70) return true;
  if (/^The [\w\s&'.-]{2,40}\.?$/i.test(t) && t.split(/\s+/).length <= 5) return true;
  // Retail / alcohol kit copy and product disclaimers
  if (/contains alcohol|must be 21|mix yourself at home|recipe card|id will be checked/i.test(t)) return true;
  if (/^\*/.test(t) && /alcohol|purchase|pick up|prices?\s+subject|change without notice/i.test(t)) return true;
  if (/prices?\s+subject to change|submit updated menus|owners?\/managers?\s+can email/i.test(t)) return true;
  if (/@[a-z0-9.-]+\.[a-z]{2,}/i.test(t) && /menu|price|update|submit|email/i.test(t)) return true;
  // Ordering-platform marketing that bleeds in from the host page
  if (
    /restaurant pos|point of sale|pos system|switch to toast|outgrown your tech|we'?ll handle the tech|guest experience platform|powering (?:restaurants|your restaurant)|built for restaurants|request a demo|talk to sales|get a free demo/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/\bfeatured\s+(?:restaurant pos|switch to|new openings)\b/i.test(t)) return true;
  if (/\b(?:toast|toasttab|square|clover|chownow|olo|spoton|grubhub|doordash|ubereats)\b.*\b(?:makes|helps|powers|platform|software|system)\b/i.test(t)) {
    return true;
  }
  // Geo/region gating and consent interstitials
  if (
    /content isn'?t available in your region|not available in your (?:region|country)|back to united states|select your (?:region|country)|change region/i.test(
      t,
    )
  ) {
    return true;
  }
  // Brand-name-only or nearly so
  const name = sanitize(businessName).toLowerCase();
  if (name && t.toLowerCase() === name.toLowerCase()) return true;
  if (name && new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[.|!]?$`, 'i').test(t)) return true;
  // Generic authenticity slogans with no street, year, or family evidence.
  if (
    /authentic\s+(mexican|italian|chinese|thai|indian|american|bbq|cuisine)\b/i.test(t) &&
    t.length < 70 &&
    !/\d|street|st\b|ave\b|road|blvd|grand rapids|wyoming/i.test(t)
  ) {
    return true;
  }
  if (
    /cooking classes?|explore(?:ing)? authentic/i.test(t) &&
    !/cook(?:ing)? school|culinary school/i.test(name)
  ) {
    return true;
  }
  return false;
}

function parseStreetCity(address) {
  const addr = sanitize(address);
  if (!addr) return { street: '', city: '', shortStreet: '' };
  const statePattern =
    'MI|Michigan|CA|California|TX|Texas|FL|Florida|NY|New York|OH|Ohio|IL|Illinois|GA|Georgia|NC|North Carolina|AZ|Arizona|CO|Colorado|WA|Washington|OR|Oregon|PA|Pennsylvania|VA|Virginia|TN|Tennessee|IN|Indiana|MO|Missouri|WI|Wisconsin|MN|Minnesota|MA|Massachusetts|MD|Maryland|SC|South Carolina|AL|Alabama|LA|Louisiana|KY|Kentucky|OK|Oklahoma|CT|Connecticut|IA|Iowa|MS|Mississippi|AR|Arkansas|KS|Kansas|UT|Utah|NV|Nevada|NM|New Mexico|NE|Nebraska|WV|West Virginia|ID|Idaho|HI|Hawaii|NH|New Hampshire|ME|Maine|MT|Montana|RI|Rhode Island|DE|Delaware|SD|South Dakota|ND|North Dakota|AK|Alaska|VT|Vermont|WY|Wyoming|DC';
  const cityMatch = addr.match(new RegExp(`,\\s*([^,]+?),\\s*(?:${statePattern})(?:\\s+\\d{5})?\\s*$`, 'i'));
  const city = cityMatch ? cityMatch[1].trim() : '';
  let street = addr;
  if (city && cityMatch && cityMatch.index > 0) {
    street = addr.slice(0, cityMatch.index).trim().replace(/,\s*$/, '');
  }
  street = street.replace(/\s+\d{5}(?:-\d{4})?.*$/, '').trim();
  // Prefer street name without number for marketing ("Burton Street SW") when possible
  const shortStreet = street.replace(/^\d{1,5}\s+/, '').trim() || street;
  return { street, city, shortStreet };
}

const CUISINE_BANKS = {
  mexican: {
    nouns: ['Mexican food', 'tacos and plates', 'homestyle Mexican cooking'],
    focus: ['tacos', 'burritos', 'plates'],
    voice: ['griddle', 'salsa bar', 'line-built'],
  },
  coffee: {
    nouns: ['specialty coffee', 'craft coffee', 'roasted coffee'],
    focus: ['espresso', 'pour-overs', 'daily cups'],
    voice: ['roastery', 'brew bar', 'cupping'],
  },
  brewery: {
    nouns: ['craft beer', 'house-brewed beer', 'taproom fare'],
    focus: ['taps', 'seasonal pours', 'scratch kitchen'],
    voice: ['taproom', 'brew floor', 'pint'],
  },
  bbq: {
    nouns: ['barbecue', 'smoked meats', 'pit barbecue'],
    focus: ['brisket', 'ribs', 'house sides'],
    voice: ['pit', 'smokehouse', 'smoker'],
  },
  bakery: {
    nouns: ['baked goods', 'fresh bread and pastry', 'daily baking'],
    focus: ['pastries', 'loaves', 'custom cakes'],
    voice: ['oven', 'proofing', 'bakery case'],
  },
  pizza: {
    nouns: ['food', 'dishes made to order', 'kitchen classics'],
    focus: ['favorites', 'daily specials', 'made-to-order plates'],
    voice: ['kitchen', 'dining room', 'table'],
  },
  pub: {
    nouns: ['bar food', 'grill classics', 'pub fare'],
    focus: ['burgers', 'cold drinks', 'shareable plates'],
    voice: ['bar', 'grill', 'happy hour'],
  },
  seafood: {
    nouns: ['fresh seafood', 'fish baskets', 'lake and ocean catches'],
    focus: ['fish dinners', 'lunch baskets', 'seafood by the pound'],
    voice: ['fryer', 'cooler', 'fresh catch'],
    hero: [
      '{name} is Wyoming\'s fish fry stop {place} — {dishes} fried fresh when you order.',
      'Come to {name} {place} for smelt, ocean perch, walleye, and catfish — {noun} by the basket or by the pound.',
      '{name} fries lunch baskets and fish dinners {place}: {dishes}, sauce on the side, no filler.',
    ],
  },
  default: {
    nouns: ['food', 'dishes made to order', 'kitchen classics'],
    focus: ['favorites', 'seasonal plates', 'daily specials'],
    voice: ['kitchen', 'dining room', 'table'],
  },
};

function pick(arr, seed) {
  if (!arr || !arr.length) return '';
  return arr[seed % arr.length];
}

// Structural labels the organizer synthesizes to shape the menu. They are
// useful as section headings but read as filler inside sentences.
const STRUCTURAL_LABEL =
  /^(?:sides?(?:\s*(?:&|and)\s*extras?)?|drinks?|beverages?|desserts?|extras?|add-?ons?|toppings?|modifiers?|mains?|menu|more to explore|food|all items?|other|misc|smokehouse|plates?|starters?|noodles?|burgers?|sandwiches|by the pound|chicken|beef|pork|seafood|shrimp|vegetarian|vegan|duck & lamb|rice|kitchen|seasonal|kids? menu|from the (?:bakery|smoker)|coffee & goods|marketplace|.*marketplace)$/i;

function cleanDishLabel(raw) {
  let n = String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s&'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = n.split(' ');
  if (words.length > 3) n = words.slice(0, 3).join(' ');
  return n.toLowerCase();
}

/**
 * Pick the phrases used inside sentences like "known for X and Y".
 * Real dish names beat category headings, and synthesized structural labels
 * are never used.
 */
function topDishLabels(categories = [], signatureItems = [], limit = 2) {
  const fromItems = [];
  for (const raw of signatureItems || []) {
    const name = typeof raw === 'string' ? raw : raw?.name || '';
    const label = cleanDishLabel(name);
    if (!label || label.length < 4 || STRUCTURAL_LABEL.test(label)) continue;
    if (!fromItems.includes(label)) fromItems.push(label);
    if (fromItems.length >= limit) break;
  }
  if (fromItems.length >= Math.min(limit, 2)) return fromItems;

  const fromCats = [];
  for (const c of categories || []) {
    const label = cleanDishLabel(c);
    if (!label || STRUCTURAL_LABEL.test(label)) continue;
    if (!fromCats.includes(label) && !fromItems.includes(label)) fromCats.push(label);
    if (fromItems.length + fromCats.length >= limit) break;
  }
  return [...fromItems, ...fromCats].slice(0, limit);
}

function supportsAuthenticClaim(storyText, origins) {
  const blob = `${storyText || ''} ${origins || ''}`.toLowerCase();
  return /familia|family recipe|from mexico|from jalisco|from michoac[aá]n|abuela|traditional recipe|born in|immigrat|originally from|roots in/i.test(
    blob,
  );
}

/**
 * Normalize venue facts from brand + menu data.
 */
function normalizeVenueFacts({
  businessName = '',
  subtype = 'default',
  address = '',
  phone = '',
  hours = '',
  yearStarted = '',
  usp = '',
  aboutStory = {},
  origins = '',
  services = [],
  categories = [],
  signatureItems = [],
  menuItemCount = 0,
} = {}) {
  const { street, city, shortStreet } = parseStreetCity(address);
  const storyParas = (aboutStory.paragraphs || [])
    .map(sanitize)
    .filter((p) => p.length > 40 && !isWeakCopy(p, businessName));
  const storyLead = sanitize(aboutStory.lead || '');
  const cleanUsp = sanitize(usp);
  const credibleStory = !isWeakCopy(storyLead, businessName) ? storyLead : storyParas[0] || '';
  const credibleUsp = !isWeakCopy(cleanUsp, businessName) ? cleanUsp : '';
  const dishLabels = topDishLabels(categories, signatureItems, 3);
  const realServices = (services || [])
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 3 && s.length <= 48);

  return {
    businessName: sanitize(businessName) || 'Restaurant',
    subtype: CUISINE_BANKS[subtype] ? subtype : 'default',
    street,
    shortStreet,
    city,
    phone: String(phone || '').trim(),
    hours: sanitize(hours),
    credibleUsp,
    credibleStory,
    storyParas,
    origins: sanitize(origins),
    canClaimAuthentic: supportsAuthenticClaim(`${storyLead} ${storyParas.join(' ')}`, origins),
    services: realServices,
    categories: categories || [],
    dishLabels,
    signatureItems: (signatureItems || []).slice(0, 6),
    menuItemCount: menuItemCount || 0,
    yearStarted: String(yearStarted || '').replace(/\D/g, '').slice(0, 4),
  };
}

function buildHeroEyebrow(facts, seed) {
  const bank = CUISINE_BANKS[facts.subtype] || CUISINE_BANKS.default;
  const subtypeHint = {
    mexican: /taco|burrito|quesadilla|plate|breakfast|mexican/i,
    coffee: /coffee|espresso|latte|tea|roast/i,
    brewery: /beer|tap|pint|ale|kitchen|pub/i,
    bbq: /bbq|brisket|rib|smoke|smokehouse|plate/i,
    bakery: /bakery|pastry|cake|bread|cookie/i,
    pizza: /pizza|pie|slice/i,
  };
  const hint = subtypeHint[facts.subtype];
  const labels = (facts.dishLabels || []).filter((l) => !hint || hint.test(l));
  // Prefer menu-derived eyebrow over stale cuisine adjectives
  if (labels.length >= 2) {
    const a = labels[0];
    const b = labels[1];
    const formats = [
      `${titleCase(a)} & ${titleCase(b)}`,
      `Known for ${titleCase(a)}`,
      `${titleCase(a)} · ${titleCase(b)}`,
    ];
    return pick(formats, seed);
  }
  if (labels.length === 1) {
    return pick([`Known for ${titleCase(labels[0])}`, titleCase(labels[0])], seed);
  }
  if (facts.city) {
    const cityLines = [
      `${facts.city} Favorite`,
      `Made in ${facts.city}`,
      `On ${facts.shortStreet || 'the corner'}`,
    ];
    return pick(cityLines, seed + 3);
  }
  const focus = pick(bank.focus, seed);
  return titleCase(focus);
}

function buildHeroLead(facts, seed) {
  if (facts.credibleUsp) return facts.credibleUsp;
  if (facts.credibleStory && facts.credibleStory.length <= 180) return facts.credibleStory;

  const bank = CUISINE_BANKS[facts.subtype] || CUISINE_BANKS.default;
  const noun = pick(bank.nouns, seed);
  const dishes = facts.dishLabels.length
    ? facts.dishLabels.slice(0, 2).join(' and ')
    : pick(bank.focus, seed + 1);
  const place = facts.shortStreet
    ? `on ${facts.shortStreet}${facts.city ? ` in ${facts.city}` : ''}`
    : facts.city
      ? `in ${facts.city}`
      : 'in the neighborhood';

  if (Array.isArray(bank.hero) && bank.hero.length) {
    const filled = bank.hero.map((t) =>
      String(t)
        .replace(/\{name\}/g, facts.businessName || 'This kitchen')
        .replace(/\{place\}/g, place)
        .replace(/\{dishes\}/g, dishes)
        .replace(/\{noun\}/g, noun),
    );
    return pick(filled, seed);
  }

  const templates = [
    `${facts.businessName} brings ${noun} ${place} — ${dishes} made to order, not the same plate you'd find anywhere else.`,
    `Stop by ${facts.businessName} ${place} for ${dishes} built fresh when you order — ${noun} with a point of view.`,
    `${facts.businessName} is where ${place.replace(/^on /, '').replace(/^in /, '')} goes for ${dishes}: ${noun} with house seasoning and no filler.`,
  ];

  // Only mention authenticity when the source story supports it
  if (facts.canClaimAuthentic) {
    templates.push(
      `${facts.businessName} brings recipes rooted in family tradition ${place} — ${dishes} with the depth only a real kitchen lineage delivers.`,
    );
  }

  return pick(templates, seed);
}

function buildAboutHeading(facts, seed) {
  if (facts.credibleStory && facts.credibleStory.length <= 72) {
    return facts.credibleStory.length > 72 ? `${facts.credibleStory.slice(0, 69)}…` : facts.credibleStory;
  }
  if (facts.city && facts.shortStreet) {
    const opts = [
      `${facts.city} from ${facts.shortStreet}`,
      `A local table on ${facts.shortStreet}`,
      `Flavor with an address in ${facts.city}`,
    ];
    return pick(opts, seed);
  }
  if (facts.city) {
    return pick(
      [`A ${facts.city} kitchen with a following`, `Made for ${facts.city}`, `The ${facts.city} stop`],
      seed,
    );
  }
  return pick([`The story behind ${facts.businessName}`, `Why regulars keep coming back`], seed);
}

function buildAboutLead(facts, seed) {
  // About lead must differ from hero lead
  if (facts.storyParas[0] && facts.storyParas[0] !== facts.credibleUsp) {
    return facts.storyParas[0];
  }
  if (facts.origins && !isWeakCopy(facts.origins, facts.businessName)) {
    return facts.origins;
  }
  const bank = CUISINE_BANKS[facts.subtype] || CUISINE_BANKS.default;
  const dishes = facts.dishLabels.length
    ? facts.dishLabels.slice(0, 2).join(', ')
    : pick(bank.focus, seed);
  if (facts.yearStarted && facts.city) {
    return `${facts.businessName} has been part of ${facts.city} since ${facts.yearStarted}, known around here for ${dishes}.`;
  }
  if (facts.street && facts.city) {
    return `${facts.businessName} cooks ${pick(bank.nouns, seed)} from ${facts.street} in ${facts.city} — known around here for ${dishes}.`;
  }
  if (facts.city) {
    return `${facts.businessName} is a ${facts.city} spot for ${dishes}, cooked the way this kitchen intends — not a generic chain plate.`;
  }
  return `${facts.businessName} is built around ${dishes} — ${pick(bank.nouns, seed + 2)} with a clear point of view.`;
}

function buildMenuIntro(facts, seed) {
  if (facts.subtype === 'seafood') {
    return pick(
      [
        'Lunch baskets, fish dinners, and sides — fried fresh when you order.',
        'From lunch baskets to fish dinners and drinks, everything is made when you order.',
        'Fish baskets, dinners by the pound, sides, and extras — priced at the counter when you order.',
      ],
      seed,
    );
  }
  const bank = CUISINE_BANKS[facts.subtype] || CUISINE_BANKS.default;
  const labels = (facts.dishLabels || []).filter(
    (label) =>
      label &&
      !/^(fish by the|by the pound|lunch baskets?|sides?|drinks?)$/i.test(label),
  );
  if (labels.length >= 2) {
    return pick(
      [
        `Browse ${labels[0]} through ${labels[labels.length - 1]} — everything made when you order.`,
        `From ${labels[0]} to ${labels[1]}, pick your plate and we'll build it fresh.`,
      ],
      seed,
    );
  }
  return pick(
    [
      `Explore the full ${pick(bank.focus, seed)} lineup — priced clearly, ready to add to your order.`,
      `Everything on this menu is made to order. Start with a favorite, then explore the rest.`,
    ],
    seed,
  );
}

function buildMenuTagline(facts, seed) {
  const bank = CUISINE_BANKS[facts.subtype] || CUISINE_BANKS.default;
  if (facts.city) {
    return pick(
      [`${facts.city}'s order-ahead menu`, `Built for ${facts.city} cravings`, `Order from ${facts.shortStreet || facts.city}`],
      seed,
    );
  }
  return pick([`Made to order`, `Kitchen-first menu`, `Fresh ${pick(bank.focus, seed)}`], seed);
}

function buildFeaturedHeading(facts, featuredItems = [], seed = 0) {
  const isPlatformCategory = (cat) =>
    /why use|order with|grubhub|doordash|ubereats|allmenus|hubbiz|tripadvisor|yelp|sign up|log in|powered by/i.test(
      String(cat || ''),
    );
  const cats = [
    ...new Set(
      (featuredItems || [])
        .map((i) => i.category)
        .filter((c) => c && !/^(sides?|drinks?)$/i.test(c) && !isPlatformCategory(c)),
    ),
  ];
  if (cats.length >= 2) {
    return pick([`${cats[0]} & ${cats[1]}`, `Start with ${cats[0]}`, `From the ${cats[0]} line`], seed);
  }
  if (cats.length === 1) return pick([`Spotlight: ${cats[0]}`, `Today's ${cats[0]}`], seed);
  if (facts.dishLabels[0]) {
    return pick([`${titleCase(facts.dishLabels[0])} worth ordering`, `Kitchen highlights`], seed);
  }
  return pick(['Worth ordering first', 'From this kitchen'], seed);
}

function titleCase(text) {
  return String(text || '')
    .replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/**
 * Plan all copy slots for a venue. Guarantees heroLead !== aboutLead when possible.
 */
function planContent(rawFacts) {
  const facts = normalizeVenueFacts(rawFacts);
  const seed = hashSeed(`${facts.businessName}::${facts.subtype}::${facts.city}::${facts.dishLabels.join(',')}`);

  let heroLead = buildHeroLead(facts, seed);
  let aboutLead = buildAboutLead(facts, seed + 11);
  // Force differentiation if they collided or either slot is still weak
  if (
    sanitize(heroLead).toLowerCase() === sanitize(aboutLead).toLowerCase() ||
    isWeakCopy(aboutLead, facts.businessName)
  ) {
    aboutLead = buildAboutLead(
      { ...facts, credibleUsp: '', credibleStory: '', storyParas: [], origins: '' },
      seed + 29,
    );
  }
  if (isWeakCopy(heroLead, facts.businessName)) {
    heroLead = buildHeroLead(
      { ...facts, credibleUsp: '', credibleStory: '' },
      seed + 41,
    );
  }

  const metaDescription = heroLead.length > 155 ? `${heroLead.slice(0, 152)}…` : heroLead;

  return {
    facts,
    heroEyebrow: buildHeroEyebrow(facts, seed + 3),
    heroLead,
    aboutHeading: buildAboutHeading(facts, seed + 7),
    aboutLead,
    menuIntro: buildMenuIntro(facts, seed + 13),
    menuTagline: buildMenuTagline(facts, seed + 17),
    metaDescription,
    featuredHeadingFor: (items) => buildFeaturedHeading(facts, items, seed + 19),
  };
}

module.exports = {
  planContent,
  normalizeVenueFacts,
  isWeakCopy,
  parseStreetCity,
  hashSeed,
  CUISINE_BANKS,
};
