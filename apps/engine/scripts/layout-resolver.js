/**
 * Layout resolver — picks a unique modern layout per restaurant based on
 * subtype, extracted data profile, and a stable seed (business name).
 */

function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || 'restaurant');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const FONT_POOLS = {
  mexican: [
    {
      heading: 'Outfit',
      body: 'Source Sans 3',
      google_url:
        'https://fonts.googleapis.com/css2?family=Outfit:wght@500;600;700&family=Source+Sans+3:wght@400;500;600&display=swap',
    },
    {
      heading: 'Archivo Black',
      body: 'Archivo',
      google_url:
        'https://fonts.googleapis.com/css2?family=Archivo+Black&family=Archivo:wght@400;500;600&display=swap',
    },
    {
      heading: 'Anton',
      body: 'Mulish',
      google_url:
        'https://fonts.googleapis.com/css2?family=Anton&family=Mulish:wght@400;500;600&display=swap',
    },
    {
      heading: 'Bricolage Grotesque',
      body: 'DM Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,600;12..96,700&family=DM+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Epilogue',
      body: 'Public Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Epilogue:wght@500;600;700;800&family=Public+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Chivo',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Chivo:wght@600;700;800;900&family=Inter:wght@400;500;600&display=swap',
    },
  ],
  coffee: [
    {
      heading: 'Cormorant Garamond',
      body: 'DM Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=DM+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Playfair Display',
      body: 'Work Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;600;700&family=Work+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Libre Baskerville',
      body: 'Karla',
      google_url:
        'https://fonts.googleapis.com/css2?family=Libre+Baskerville:wght@400;700&family=Karla:wght@400;500;600&display=swap',
    },
    {
      heading: 'Marcellus',
      body: 'Jost',
      google_url:
        'https://fonts.googleapis.com/css2?family=Marcellus&family=Jost:wght@400;500;600&display=swap',
    },
    {
      heading: 'Gilda Display',
      body: 'Figtree',
      google_url:
        'https://fonts.googleapis.com/css2?family=Gilda+Display&family=Figtree:wght@400;500;600&display=swap',
    },
  ],
  classic: [
    {
      heading: 'Fraunces',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Cormorant',
      body: 'Lato',
      google_url:
        'https://fonts.googleapis.com/css2?family=Cormorant:wght@500;600;700&family=Lato:wght@400;500;600&display=swap',
    },
    {
      heading: 'EB Garamond',
      body: 'Nunito Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=EB+Garamond:wght@500;600;700&family=Nunito+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Crimson Pro',
      body: 'Figtree',
      google_url:
        'https://fonts.googleapis.com/css2?family=Crimson+Pro:wght@500;600;700&family=Figtree:wght@400;500;600&display=swap',
    },
    {
      heading: 'Bodoni Moda',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,500;6..96,600;6..96,700&family=Inter:wght@400;500;600&display=swap',
    },
  ],
  bistro: [
    {
      heading: 'DM Serif Display',
      body: 'DM Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=DM+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Lora',
      body: 'Rubik',
      google_url:
        'https://fonts.googleapis.com/css2?family=Lora:wght@500;600;700&family=Rubik:wght@400;500;600&display=swap',
    },
    {
      heading: 'Spectral',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Spectral:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Petrona',
      body: 'Karla',
      google_url:
        'https://fonts.googleapis.com/css2?family=Petrona:wght@500;600;700&family=Karla:wght@400;500;600&display=swap',
    },
    {
      heading: 'Zilla Slab',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Zilla+Slab:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
  ],
  editorial: [
    {
      heading: 'Oswald',
      body: 'Source Sans 3',
      google_url:
        'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Source+Sans+3:wght@400;500;600&display=swap',
    },
    {
      heading: 'Bebas Neue',
      body: 'Barlow',
      google_url:
        'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Barlow:wght@400;500;600&display=swap',
    },
    {
      heading: 'Fjalla One',
      body: 'Work Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Fjalla+One&family=Work+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Anton',
      body: 'Barlow',
      google_url:
        'https://fonts.googleapis.com/css2?family=Anton&family=Barlow:wght@400;500;600&display=swap',
    },
    {
      heading: 'Archivo Black',
      body: 'IBM Plex Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Archivo+Black&family=IBM+Plex+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Big Shoulders Display',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@600;700;800;900&family=Inter:wght@400;500;600&display=swap',
    },
  ],
  minimal: [
    {
      heading: 'Newsreader',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600;6..72,700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Instrument Serif',
      body: 'Instrument Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Instrument+Sans:wght@400;500;600&display=swap',
    },
    {
      heading: 'Inter Tight',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Inter+Tight:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Fraunces',
      body: 'Instrument Sans',
      google_url:
        'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Instrument+Sans:wght@400;500;600&display=swap',
    },
  ],
  gallery: [
    {
      heading: 'Space Grotesk',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Sora',
      body: 'Manrope',
      google_url:
        'https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=Manrope:wght@400;500;600&display=swap',
    },
    {
      heading: 'Syne',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Syne:wght@500;600;700;800&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Unbounded',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Unbounded:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
    {
      heading: 'Familjen Grotesk',
      body: 'Inter',
      google_url:
        'https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&display=swap',
    },
  ],
  taqueria: [],
};

FONT_POOLS.taqueria = FONT_POOLS.mexican;

const LAYOUT_PRESETS = {
  taqueria: {
    layout: 'taqueria',
    heroStyle: 'taqueria',
    menuMode: 'side-list',
    homeSections: ['hero', 'location', 'menu', 'specialties', 'trust', 'about'],
    tokens: { radius: '12px', maxw: '1180px', density: 'comfortable' },
    fontPool: 'mexican',
  },
  cinematic: {
    layout: 'cinematic',
    heroStyle: 'cinematic',
    menuMode: 'cards',
    homeSections: ['hero', 'trust', 'featured'],
    tokens: { radius: '18px', maxw: '1200px', density: 'spacious' },
    fontPool: 'coffee',
  },
  classic: {
    layout: 'classic',
    heroStyle: 'split',
    menuMode: 'cards',
    homeSections: ['hero', 'featured', 'trust', 'about'],
    tokens: { radius: '14px', maxw: '1100px', density: 'balanced' },
    fontPool: 'classic',
  },
  bistro: {
    layout: 'bistro',
    heroStyle: 'split',
    menuMode: 'magazine',
    homeSections: ['hero', 'featured', 'services', 'about'],
    tokens: { radius: '8px', maxw: '1040px', density: 'cozy' },
    fontPool: 'bistro',
  },
  editorial: {
    layout: 'editorial',
    heroStyle: 'editorial',
    menuMode: 'magazine',
    homeSections: ['hero', 'trust', 'featured-scroll', 'about'],
    tokens: { radius: '4px', maxw: '1280px', density: 'bold' },
    fontPool: 'editorial',
  },
  minimal: {
    layout: 'minimal',
    heroStyle: 'minimal',
    menuMode: 'compact',
    homeSections: ['hero', 'featured', 'location', 'about'],
    tokens: { radius: '20px', maxw: '880px', density: 'airy' },
    fontPool: 'minimal',
  },
  gallery: {
    layout: 'gallery',
    heroStyle: 'gallery',
    menuMode: 'board-gallery',
    homeSections: ['hero', 'location', 'menu-boards', 'gallery', 'about'],
    tokens: { radius: '10px', maxw: '1240px', density: 'visual' },
    fontPool: 'gallery',
  },
};

// Candidate layout pools per subtype. The first entry is the most
// cuisine-typical, but every candidate is a legitimate choice — the seeded
// scorer below decides per venue so same-subtype sites stay *similar* (drawn
// from a curated pool) without being *identical*.
const SUBTYPE_LAYOUTS = {
  mexican: ['taqueria', 'editorial', 'gallery', 'bistro'],
  coffee: ['cinematic', 'minimal', 'gallery', 'bistro'],
  brewery: ['editorial', 'gallery', 'classic'],
  bbq: ['editorial', 'bistro', 'classic'],
  bakery: ['bistro', 'gallery', 'minimal', 'classic'],
  pizza: ['editorial', 'classic', 'bistro'],
  sushi: ['minimal', 'editorial', 'cinematic'],
  seafood: ['cinematic', 'classic', 'bistro'],
  diner: ['bistro', 'editorial', 'classic', 'minimal'],
  pub: ['editorial', 'classic', 'bistro', 'cinematic'],
  thai: ['bistro', 'editorial', 'classic'],
  indian: ['editorial', 'bistro', 'classic'],
  vietnamese: ['bistro', 'minimal', 'classic'],
  default: ['classic', 'bistro', 'editorial', 'cinematic', 'minimal'],
};

// Deterministic 0..1 jitter unique to (business × candidate). This is what
// lets two venues of the same cuisine and similar data land on different
// layouts, while a fixed venue always resolves to the same site.
function seededJitter(businessName, layoutId) {
  return (hashSeed(`${businessName}::${layoutId}`) % 10000) / 10000;
}

// Score how well a layout fits the extracted data profile. Strong data
// signals (boards-only, very large or very small menus) dominate; cuisine and
// jitter provide diversity when the data is ambiguous.
function scoreLayout(layoutId, { subtype, siteProfile, profileLayout, candidateRank, businessName }) {
  let score = 0;

  // Cuisine-typicality: earlier candidates in the pool are more on-brand.
  score += Math.max(0, 1.0 - candidateRank * 0.25);

  // niches.json layout is a soft prior, not a hard lock.
  if (profileLayout && layoutId === profileLayout) score += 1.1;

  const items = siteProfile.menuItemCount || 0;

  // Menu photos on a board but no structured list → gallery is the honest fit.
  if (siteProfile.hasMenuBoards && !siteProfile.hasStructuredMenu) {
    if (layoutId === 'gallery') score += 4.5;
    if (layoutId === 'cinematic') score += 1.0;
  }

  // Large text menus need a dense presentation (magazine / side-list).
  if (items > 28) {
    if (layoutId === 'editorial' || layoutId === 'bistro') score += 1.6;
    if (layoutId === 'taqueria') score += 1.3;
    if (layoutId === 'cinematic') score -= 1.6;
    if (layoutId === 'minimal') score -= 2.0;
  }

  // Tiny menus read best as a minimal single-focus page.
  if (items > 0 && items <= 10) {
    if (layoutId === 'minimal') score += 2.2;
    if (layoutId === 'editorial') score -= 0.8;
  }

  // Photo-rich sources reward image-forward compositions.
  if (siteProfile.hasProductPhotos) {
    if (['cinematic', 'gallery', 'classic'].includes(layoutId)) score += 0.9;
  }

  // Per-venue jitter (bounded so it can overturn the cuisine prior for real
  // per-venue diversity, but not a strong data signal like boards-only).
  score += seededJitter(businessName, layoutId) * 3.2;

  return score;
}

function pickLayout({ subtype, siteProfile, businessName, profileLayout }) {
  const pool = SUBTYPE_LAYOUTS[subtype] || SUBTYPE_LAYOUTS.default;
  const candidates = pool.filter((id) => LAYOUT_PRESETS[id]);
  // Always consider the niche prior even if it is not in the cuisine pool.
  if (profileLayout && LAYOUT_PRESETS[profileLayout] && !candidates.includes(profileLayout)) {
    candidates.push(profileLayout);
  }
  if (!candidates.length) return 'classic';

  let best = candidates[0];
  let bestScore = -Infinity;
  candidates.forEach((layoutId, rank) => {
    const s = scoreLayout(layoutId, {
      subtype,
      siteProfile,
      profileLayout,
      candidateRank: rank,
      businessName,
    });
    if (s > bestScore) {
      bestScore = s;
      best = layoutId;
    }
  });
  return best;
}

// Keep the hero first, then seeded-shuffle the remaining sections so the
// home-page information architecture varies between venues (up to (n-1)!
// orderings instead of a handful of rotations).
function varySectionOrder(sections, seed) {
  if (!Array.isArray(sections) || sections.length <= 2) return [...(sections || [])];
  const [head, ...rest] = sections;
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [head, ...rest];
}

function pickFonts(fontPoolKey, seed, profileFonts, brandFonts) {
  // Fonts explicitly extracted from the source brand always win.
  if (brandFonts?.heading && brandFonts?.google_url) {
    return { ...brandFonts };
  }
  const pool = FONT_POOLS[fontPoolKey] || FONT_POOLS.classic;
  const candidates = pool.length ? [...pool] : [FONT_POOLS.classic[0]];
  // Fold the niche/subtype default in as one option so it still surfaces,
  // but no longer short-circuits every same-subtype site to one typeface.
  if (profileFonts?.heading && profileFonts?.google_url) {
    if (!candidates.some((f) => f.heading === profileFonts.heading)) {
      candidates.unshift({ ...profileFonts });
    }
  }
  return candidates[seed % candidates.length];
}

// Typography treatment is a separate axis from the typeface pairing: the same
// pair can read as a quiet editorial page or a loud poster depending on case,
// tracking, weight and scale ratio. Each layout allows a few personas that suit
// it, and the venue seed picks one.
const PERSONA_BY_LAYOUT = {
  taqueria: ['poster-condensed', 'display-tight', 'grotesk-modern'],
  cinematic: ['serif-elegant', 'display-tight', 'grotesk-modern'],
  classic: ['serif-elegant', 'humanist-soft', 'editorial-caps'],
  bistro: ['serif-elegant', 'humanist-soft', 'minimal-quiet'],
  editorial: ['editorial-caps', 'poster-condensed', 'display-tight'],
  minimal: ['minimal-quiet', 'humanist-soft', 'serif-elegant'],
  gallery: ['grotesk-modern', 'minimal-quiet', 'editorial-caps'],
};

// Display faces with no lowercase design (or very heavy caps) should not be
// forced through an uppercase persona — it flattens them into a wall.
const ALL_CAPS_FACES = /^(Anton|Bebas Neue|Archivo Black|Big Shoulders Display|Unbounded)$/i;

function pickTypePersona(layoutId, fonts, seed, brandPersona) {
  if (brandPersona && PERSONA_BY_LAYOUT[layoutId]?.includes(brandPersona)) return brandPersona;
  let options = (PERSONA_BY_LAYOUT[layoutId] || ['grotesk-modern']).slice();
  if (ALL_CAPS_FACES.test(fonts?.heading || '')) {
    const lowered = options.filter((p) => p !== 'editorial-caps' && p !== 'poster-condensed');
    if (lowered.length) options = lowered;
  }
  return options[seed % options.length];
}

// Header architectures. The header is the first thing a visitor reads on every
// page, so shipping one shared treatment made every generated site look like
// the same product. Each layout allows a few headers that suit its density.
const NAV_BY_LAYOUT = {
  taqueria: ['bordered', 'rail', 'floating'],
  cinematic: ['floating', 'split-pill', 'minimal'],
  classic: ['stacked', 'rail', 'floating'],
  bistro: ['stacked', 'rail', 'bordered'],
  editorial: ['bordered', 'rail', 'stacked'],
  minimal: ['minimal', 'floating', 'rail'],
  gallery: ['split-pill', 'floating', 'minimal'],
};

const NAV_STYLES = ['floating', 'rail', 'stacked', 'bordered', 'minimal', 'split-pill'];

function pickNavStyle(layoutId, seed, brandNav) {
  if (brandNav && NAV_STYLES.includes(brandNav)) return brandNav;
  const options = NAV_BY_LAYOUT[layoutId] || ['rail', 'floating'];
  return options[seed % options.length];
}

// Interaction personality — how surfaces respond to a pointer. Paired to the
// layout so a poster-loud venue feels punchier than a quiet minimal one.
const INTERACTION_BY_LAYOUT = {
  taqueria: ['lift', 'glow', 'tilt'],
  cinematic: ['glow', 'lift', 'sweep'],
  classic: ['frame', 'lift', 'sweep'],
  bistro: ['sweep', 'frame', 'lift'],
  editorial: ['frame', 'sweep', 'lift'],
  minimal: ['sweep', 'frame', 'lift'],
  gallery: ['tilt', 'glow', 'lift'],
};

const INTERACTION_STYLES = ['lift', 'sweep', 'frame', 'glow', 'tilt'];

function pickInteractionStyle(layoutId, seed, brandFx) {
  if (brandFx && INTERACTION_STYLES.includes(brandFx)) return brandFx;
  const options = INTERACTION_BY_LAYOUT[layoutId] || INTERACTION_STYLES;
  return options[seed % options.length];
}

// Hero archetypes that read well for each layout family. The chosen layout no
// longer dictates a single hero — a per-venue seed selects among compatible
// styles, so two same-layout venues still open differently.
const HERO_BY_LAYOUT = {
  taqueria: ['taqueria', 'split', 'editorial'],
  cinematic: ['cinematic', 'split', 'minimal'],
  classic: ['split', 'cinematic', 'editorial'],
  bistro: ['split', 'editorial', 'minimal'],
  editorial: ['editorial', 'split', 'gallery'],
  minimal: ['minimal', 'split', 'cinematic'],
  gallery: ['gallery', 'cinematic', 'editorial'],
};

function pickHeroStyle(layoutId, preset, siteProfile, seed) {
  let options = (HERO_BY_LAYOUT[layoutId] || [preset.heroStyle]).slice();
  // The gallery hero is a board mosaic — it needs real boards to fill the tiles.
  if ((siteProfile.menuBoardCount || 0) < 3) options = options.filter((h) => h !== 'gallery');
  if (!options.length) options = [preset.heroStyle];
  return options[seed % options.length];
}

// Menu surface follows the data first, then a seeded pick among the surfaces
// that suit that data — so two same-cuisine venues can present the menu
// differently (magazine vs side-list vs cards) instead of always the preset.
function pickMenuSurface(preset, siteProfile, seed) {
  const items = siteProfile.menuItemCount || 0;
  const cats = (siteProfile.categories || []).length || siteProfile.categoryCount || 0;
  const photoCoverage = siteProfile.menuImageCoverage || 0;
  const hasDishPhotos =
    !!siteProfile.hasProductPhotos || (siteProfile.menuImageCount || 0) > 0 || photoCoverage > 0.15;
  const categoryPhotos = siteProfile.categoryImageCount || 0;

  const breakfastLed =
    !!siteProfile.breakfastLed ||
    /\b(breakfast|omelette|omelet|pancake|toast|hash brown)\b/.test(
      `${(siteProfile.categories || []).join(' ')} ${siteProfile.categoryBlob || ''}`.toLowerCase(),
    );

  if (siteProfile.hasMenuBoards && !siteProfile.hasStructuredMenu) return 'board-gallery';
  if (!hasDishPhotos && categoryPhotos >= Math.max(2, Math.ceil(cats * 0.4))) {
    return 'category-showcase';
  }

  const options = [];

  // Breakfast / diner listings are text-heavy: magazine and side-list scan
  // better than identical card grids across every Hubbiz/allmenus venue.
  if (breakfastLed && !hasDishPhotos) {
    options.push('magazine', 'side-list', 'compact');
  }

  // A taproom / brewery menu is a drink list — dense magazine or side-list
  // surfaces read as a proper beer board; card grids of bottle photos do not.
  if (siteProfile.beverageLed) {
    options.push('magazine', 'side-list', 'compact');
  }

  // Photo-rich mid menus → visual cards or category showcase
  if (hasDishPhotos && items >= 6 && items <= 36 && photoCoverage >= 0.25) {
    options.push('cards');
  }
  // Section art is useful once per category, but is not dish-card evidence.
  if (categoryPhotos >= 2 && cats >= 2) {
    options.push('category-showcase');
  }
  // Large menus → scannable list or magazine
  if (items > 24 || cats >= 5) options.push('magazine', 'side-list');
  // Mid photo-less menus still need variety: magazine, side-list and compact
  // all work without dish photos, so do not collapse every mid menu to compact.
  if (!hasDishPhotos && items > 10 && items <= 28) {
    options.push('magazine', 'side-list', 'compact');
  }
  // Small menus → compact or cards
  if (items > 0 && items <= 16) options.push('compact', 'cards');
  // Horizontal rail works when categories are few and photo-backed
  if (hasDishPhotos && cats >= 3 && cats <= 7 && items <= 40) options.push('category-rail');
  // Ordering-forward with modifiers
  if (siteProfile.hasModifiers) options.push('side-list');

  const presetNeedsDishPhotos = ['category-rail'].includes(preset.menuMode);
  const presetNeedsCategoryPhotos = preset.menuMode === 'category-showcase';
  const photoLessLargeCards = preset.menuMode === 'cards' && !hasDishPhotos && items > 16;
  if (
    (!presetNeedsDishPhotos || hasDishPhotos) &&
    (!presetNeedsCategoryPhotos || categoryPhotos > 0) &&
    !photoLessLargeCards
  ) {
    options.push(preset.menuMode);
  }

  // board-gallery renders scanned menu photos — never pick it without boards,
  // or the menu page ships empty.
  const uniq = [...new Set(options.filter(Boolean))].filter(
    (mode) => mode !== 'board-gallery' || siteProfile.hasMenuBoards,
  );
  if (!uniq.length) return siteProfile.hasMenuBoards ? 'board-gallery' : 'cards';
  return uniq[seed % uniq.length];
}

// Optional pages beyond the core four. Eligibility is evidence-gated so we
// never invent a Catering page for a coffee shop that never mentioned it.
const PAGE_REGISTRY = {
  index: { id: 'index', title: 'Home', file: 'index.html', required: true },
  menu: { id: 'menu', title: 'Menu', file: 'menu.html', required: true },
  drinks: {
    id: 'drinks',
    title: 'Drinks',
    file: 'drinks.html',
    required: false,
    eligible: (p) =>
      !!p.hasDrinkMenu &&
      (p.drinkItemCount || 0) >= 4 &&
      (p.menuItemCount || 0) >= 10,
  },
  about: { id: 'about', title: 'About', file: 'about.html', required: true },
  catering: {
    id: 'catering',
    title: 'Catering',
    file: 'catering.html',
    required: false,
    eligible: (p) => p.cateringTier === 'page',
  },
  contact: { id: 'contact', title: 'Contact', file: 'contact.html', required: true },
};

function planPages(siteProfile) {
  const pages = [];
  for (const def of Object.values(PAGE_REGISTRY)) {
    if (def.required || (def.eligible && def.eligible(siteProfile))) {
      pages.push({ id: def.id, title: def.title, file: def.file });
    }
  }
  return pages;
}

// ── Homepage composition recipes ─────────────────────────
// Composition is separate from visual skin (layout) and menu-page surface.
// Recipes intentionally omit menu previews when place/story is a better fit.

const SECTION_ELIGIBILITY = {
  hero: () => true,
  location: (p) => !!(p.hasContact || p.hasHours),
  trust: (p) => !!p.hasTrustStats,
  about: () => true,
  services: (p) => (p.serviceCount || 0) >= 2,
  specialties: (p) => (p.featureableCategoryCount || 0) >= 2,
  featured: (p) => !!p.hasStructuredMenu && (p.menuItemCount || 0) >= 4,
  'featured-scroll': (p) => !!p.hasStructuredMenu && (p.menuItemCount || 0) >= 6,
  menu: (p) => (!!p.hasStructuredMenu && (p.menuItemCount || 0) >= 4) || !!p.hasMenuBoards,
  'menu-boards': (p) => !!p.hasMenuBoards,
  catering: (p) => p.cateringTier === 'section' || p.cateringTier === 'page',
  // Three is the minimum that reads as a deliberate gallery rather than a
  // couple of stray photos.
  gallery: (p) => (p.galleryPhotoCount || 0) >= 3,
  locations: (p) => (p.locationCount || 0) > 1,
};

const COMPOSITION_RECIPES = {
  'commerce-forward': {
    slots: ['hero', 'featured', 'trust', 'about', 'location'],
    prefersMenu: true,
  },
  'commerce-scroll': {
    slots: ['hero', 'featured-scroll', 'about', 'location'],
    prefersMenu: true,
  },
  'place-forward': {
    slots: ['hero', 'location', 'about', 'services', 'trust'],
    prefersMenu: false,
  },
  'story-forward': {
    slots: ['hero', 'about', 'specialties', 'location', 'services'],
    prefersMenu: false,
  },
  'boards-forward': {
    slots: ['hero', 'menu-boards', 'location', 'about'],
    prefersMenu: true,
  },
  'menu-block': {
    slots: ['hero', 'menu', 'specialties', 'about', 'location'],
    prefersMenu: true,
  },
  minimal: {
    slots: ['hero', 'about', 'location'],
    prefersMenu: false,
  },
  'hybrid-taste': {
    slots: ['hero', 'specialties', 'featured', 'about'],
    prefersMenu: true,
  },
  'events-forward': {
    slots: ['hero', 'catering', 'about', 'location', 'featured'],
    prefersMenu: false,
  },
};

const SUBTYPE_RECIPE_BIAS = {
  mexican: ['menu-block', 'commerce-forward', 'story-forward', 'place-forward', 'hybrid-taste'],
  coffee: ['story-forward', 'minimal', 'place-forward', 'commerce-forward', 'commerce-scroll'],
  brewery: ['story-forward', 'commerce-scroll', 'place-forward', 'minimal'],
  pub: ['story-forward', 'place-forward', 'commerce-scroll', 'hybrid-taste'],
  seafood: ['commerce-forward', 'hybrid-taste', 'story-forward', 'place-forward', 'menu-block'],
  bbq: ['commerce-scroll', 'story-forward', 'commerce-forward', 'place-forward'],
  bakery: ['place-forward', 'minimal', 'commerce-forward', 'story-forward'],
  pizza: ['commerce-forward', 'hybrid-taste', 'place-forward', 'commerce-scroll'],
  default: ['commerce-forward', 'place-forward', 'story-forward', 'minimal', 'commerce-scroll'],
};

function sectionEligible(id, siteProfile) {
  const fn = SECTION_ELIGIBILITY[id];
  return fn ? !!fn(siteProfile) : false;
}

function fillRecipeSlots(recipeSlots, siteProfile, seed) {
  const sections = [];
  const used = new Set();
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };

  const substitutes = [
    'about',
    'location',
    'trust',
    'services',
    'specialties',
    'featured',
    'featured-scroll',
    'menu-boards',
    'gallery',
    'catering',
    'locations',
  ];

  for (const slot of recipeSlots) {
    if (slot === 'hero') {
      sections.push({ id: 'hero', variant: 'default' });
      used.add('hero');
      continue;
    }
    if (sectionEligible(slot, siteProfile) && !used.has(slot)) {
      const variantSeed = next();
      let variant = 'default';
      if (slot === 'featured') variant = variantSeed % 2 === 0 ? 'cards' : 'compact-cards';
      if (slot === 'about') variant = variantSeed % 2 === 0 ? 'teaser' : 'split-teaser';
      sections.push({ id: slot, variant });
      used.add(slot);
      continue;
    }
    // Substitute another eligible unused section instead of leaving a hole
    const alt = substitutes.find((id) => !used.has(id) && sectionEligible(id, siteProfile));
    if (alt) {
      sections.push({ id: alt, variant: 'default' });
      used.add(alt);
    }
  }

  // Always keep hero first; shuffle the rest lightly for IA variety
  if (sections.length > 2) {
    const [head, ...rest] = sections;
    const ordered = varySectionOrder(
      rest.map((x) => x.id),
      seed + 17,
    );
    const byId = Object.fromEntries(sections.map((x) => [x.id, x]));
    return [head, ...ordered.map((id) => byId[id]).filter(Boolean)];
  }
  return sections;
}

const MENU_SLOTS = ['featured', 'featured-scroll', 'specialties', 'menu-boards', 'menu'];
const MIN_HOME_SECTIONS = 4;
const MAX_HOME_SECTIONS = 6;

/**
 * Keep the homepage between "thin" and "overstuffed".
 *
 * A recipe whose slots were mostly ineligible can leave a venue with a
 * hero and little else, and an ordering site with a real menu should always
 * offer at least one path into the food — but only one.
 */
function balanceHome(sections, siteProfile, seed) {
  const used = new Set(sections.map((s) => s.id));

  const menuSlotsPresent = MENU_SLOTS.filter((id) => used.has(id));
  if (!menuSlotsPresent.length) {
    const candidates = MENU_SLOTS.filter((id) => sectionEligible(id, siteProfile));
    if (candidates.length) {
      const pick = candidates[seed % candidates.length];
      sections.push({ id: pick, variant: 'default' });
      used.add(pick);
    }
  } else if (menuSlotsPresent.length > 1) {
    // Two menu surfaces on one page restate the same dishes; keep the first.
    for (const id of menuSlotsPresent.slice(1)) {
      const idx = sections.findIndex((s) => s.id === id);
      if (idx > -1) sections.splice(idx, 1);
      used.delete(id);
    }
  }

  const backfill = ['about', 'location', 'trust', 'services', 'specialties', 'gallery'];
  for (const id of backfill) {
    if (sections.length >= MIN_HOME_SECTIONS) break;
    if (used.has(id) || !sectionEligible(id, siteProfile)) continue;
    sections.push({ id, variant: 'default' });
    used.add(id);
  }

  if (sections.length < 2) sections.push({ id: 'about', variant: 'teaser' });
  if (sections.length > MAX_HOME_SECTIONS) sections.length = MAX_HOME_SECTIONS;

  // Having more than one storefront is a fact about the business, not a styling
  // choice, so it is guaranteed a slot rather than left to the seeded shuffle
  // (and added after the cap so it cannot be trimmed away).
  if (sectionEligible('locations', siteProfile) && !used.has('locations')) {
    sections.push({ id: 'locations', variant: 'default' });
  }

  return sections;
}

function recipeFeasible(recipe, siteProfile) {
  // A recipe that requires menu must actually have menu data, and vice versa
  // for place-forward when contact exists.
  const eligibleCount = recipe.slots.filter((id) => id === 'hero' || sectionEligible(id, siteProfile)).length;
  if (eligibleCount < 2) return false;
  if (recipe.prefersMenu) {
    return (
      sectionEligible('featured', siteProfile) ||
      sectionEligible('menu', siteProfile) ||
      sectionEligible('menu-boards', siteProfile) ||
      sectionEligible('featured-scroll', siteProfile)
    );
  }
  // Non-menu recipes should still produce a place or story home
  return sectionEligible('about', siteProfile) || sectionEligible('location', siteProfile);
}

function composeHome({ layoutId, subtype, siteProfile, businessName, seed }) {
  const bias = SUBTYPE_RECIPE_BIAS[subtype] || SUBTYPE_RECIPE_BIAS.default;
  // Soft prior: boards-only venues prefer boards-forward; tiny menus prefer minimal/place
  let candidates = [...bias];
  if (siteProfile.hasMenuBoards && !siteProfile.hasStructuredMenu) {
    candidates = ['boards-forward', ...candidates.filter((c) => c !== 'boards-forward')];
  }
  if ((siteProfile.menuItemCount || 0) > 0 && (siteProfile.menuItemCount || 0) < 8) {
    candidates = ['minimal', 'place-forward', 'story-forward', ...candidates];
  }
  if (layoutId === 'gallery') {
    candidates = ['boards-forward', 'place-forward', ...candidates];
  }
  if (layoutId === 'taqueria' && (siteProfile.featureableCategoryCount || 0) >= 2) {
    candidates = ['menu-block', 'hybrid-taste', ...candidates];
  }
  if (siteProfile.cateringTier === 'page' || siteProfile.cateringTier === 'section') {
    candidates = ['events-forward', 'story-forward', ...candidates];
  }

  // Dedupe while preserving order
  const seen = new Set();
  candidates = candidates.filter((id) => {
    if (seen.has(id) || !COMPOSITION_RECIPES[id]) return false;
    seen.add(id);
    return true;
  });

  const feasible = candidates.filter((id) => recipeFeasible(COMPOSITION_RECIPES[id], siteProfile));
  const pool = feasible.length ? feasible : ['minimal', 'place-forward', 'commerce-forward'].filter(
    (id) => COMPOSITION_RECIPES[id] && recipeFeasible(COMPOSITION_RECIPES[id], siteProfile),
  );
  const recipeId = pool.length ? pool[seed % pool.length] : 'minimal';
  const recipe = COMPOSITION_RECIPES[recipeId] || COMPOSITION_RECIPES.minimal;
  const sections = fillRecipeSlots(recipe.slots, siteProfile, seed);
  balanceHome(sections, siteProfile, seed);

  return {
    recipe: recipeId,
    sections,
    sectionIds: sections.map((s) => s.id),
  };
}

function resolveSiteDesign({ subtype, profile = {}, siteProfile = {}, businessName = '', brandDesign = {} }) {
  const seed = hashSeed(businessName);
  const normalizedSubtype = SUBTYPE_LAYOUTS[subtype] ? subtype : 'default';

  // An explicit layout from extraction is a hard override; niches.json
  // profile.layout is only a prior fed into the scorer.
  let layoutId = brandDesign.layout && LAYOUT_PRESETS[brandDesign.layout] ? brandDesign.layout : null;
  if (!layoutId) {
    layoutId = pickLayout({
      subtype: normalizedSubtype,
      siteProfile,
      businessName,
      profileLayout: LAYOUT_PRESETS[profile.layout] ? profile.layout : null,
    });
  }

  const preset = LAYOUT_PRESETS[layoutId] || LAYOUT_PRESETS.classic;
  // Salt the per-axis seeds with stable per-venue data (menu size, boards,
  // category count) as well as the name and chosen layout. Two venues that
  // differ in name OR extracted data then diverge across variant / font /
  // section order — so same-cuisine sites stay similar without being clones.
  const dataSalt = `${layoutId}:${siteProfile.menuItemCount || 0}:${siteProfile.menuBoardCount || 0}:${(siteProfile.categories || []).join('|')}:${siteProfile.menuModeHint || ''}`;
  const variant = hashSeed(`${businessName}::variant::${dataSalt}`) % 2 === 0 ? 'a' : 'b';
  const fonts = pickFonts(
    preset.fontPool,
    hashSeed(`${businessName}::font::${dataSalt}`),
    profile.fonts,
    brandDesign.fonts,
  );

  // Composition is a first-class axis — recipes can omit menu previews and
  // substitute gated sections instead of silently rendering empty blocks.
  const composed = composeHome({
    layoutId,
    subtype: normalizedSubtype,
    siteProfile,
    businessName,
    seed: hashSeed(`${businessName}::compose::${dataSalt}`),
  });

  // Hero and menu surface are decoupled from the layout preset: a source
  // override wins, otherwise a per-venue seed picks among compatible options.
  const heroStyle = brandDesign.heroStyle && HERO_BY_LAYOUT[layoutId]?.includes(brandDesign.heroStyle)
    ? brandDesign.heroStyle
    : pickHeroStyle(layoutId, preset, siteProfile, hashSeed(`${businessName}::hero::${dataSalt}`));
  const menuMode = pickMenuSurface(preset, siteProfile, hashSeed(`${businessName}::menu::${dataSalt}`));
  const pagePlan = planPages(siteProfile);
  const typePersona = pickTypePersona(
    layoutId,
    fonts,
    hashSeed(`${businessName}::type::${dataSalt}`),
    brandDesign.typePersona,
  );
  const navStyle = pickNavStyle(
    layoutId,
    hashSeed(`${businessName}::nav::${dataSalt}`),
    brandDesign.navStyle,
  );
  const interactionStyle = pickInteractionStyle(
    layoutId,
    hashSeed(`${businessName}::fx::${dataSalt}`),
    brandDesign.interactionStyle,
  );

  return {
    layout: preset.layout,
    layoutVariant: variant,
    heroStyle,
    menuMode,
    typePersona,
    navStyle,
    interactionStyle,
    homeSections: composed.sectionIds,
    homeSectionPlan: composed.sections,
    compositionRecipe: composed.recipe,
    pagePlan,
    fonts,
    tokens: { ...preset.tokens },
    menuCategoryOrder: profile.menu_category_order || null,
  };
}

module.exports = {
  resolveSiteDesign,
  pickLayout,
  pickHeroStyle,
  pickMenuSurface,
  pickTypePersona,
  pickNavStyle,
  pickInteractionStyle,
  composeHome,
  planPages,
  varySectionOrder,
  hashSeed,
  LAYOUT_PRESETS,
  PERSONA_BY_LAYOUT,
  NAV_BY_LAYOUT,
  NAV_STYLES,
  INTERACTION_BY_LAYOUT,
  INTERACTION_STYLES,
  SUBTYPE_LAYOUTS,
  COMPOSITION_RECIPES,
  PAGE_REGISTRY,
  SECTION_ELIGIBILITY,
};
