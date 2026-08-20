/**
 * Palette engine — produces a per-venue color theme.
 *
 * Priority:
 *   1. Confident brand colors extracted from the source site win (authentic).
 *   2. Otherwise pick a curated, cuisine-appropriate mood by a per-venue seed
 *      and apply a small deterministic hue/lightness rotation, so two venues of
 *      the same cuisine get genuinely different (but on-brand) themes instead of
 *      collapsing to one hardcoded fallback.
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

// ── color utils ──────────────────────────────────────────────
function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function hexToRgb(hex) {
  const m = String(hex || '').trim().replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const int = parseInt(full, 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function rgbToHex({ r, g, b }) {
  const to = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function rgbToHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  const d = max - min;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case r: h = ((g - b) / d) % 6; break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

function hslToRgb({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return { r: (rp + m) * 255, g: (gp + m) * 255, b: (bp + m) * 255 };
}

function rotateColor(hex, degrees, lightnessDelta = 0, satDelta = 0) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const hsl = rgbToHsl(rgb);
  hsl.h = (hsl.h + degrees + 360) % 360;
  hsl.l = clamp(hsl.l + lightnessDelta, 0.04, 0.96);
  hsl.s = clamp(hsl.s + satDelta, 0, 1);
  return rgbToHex(hslToRgb(hsl));
}

function rgba(hex, alpha) {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(255,255,255,${alpha})`;
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})`;
}

// ── curated moods ────────────────────────────────────────────
// Each entry is a complete, contrast-checked theme. `tone` marks light vs dark
// so downstream rotation stays within safe lightness bounds.
const MOODS = {
  chiliNoir:   { tone: 'dark',  bg: '#180D0A', surface: '#241511', primary: '#8B1E12', accent: '#F4A024', text: '#FFF6EC', muted: '#D6AC86' },
  agaveDusk:   { tone: 'dark',  bg: '#12160F', surface: '#1B2016', primary: '#3B5A2B', accent: '#E4A11B', text: '#F4F1E6', muted: '#B9C2A3' },
  terracotta:  { tone: 'dark',  bg: '#1C120C', surface: '#2A1912', primary: '#A23B1E', accent: '#E9B44C', text: '#FBEFE2', muted: '#D3A987' },
  cantinaClay: { tone: 'light', bg: '#FBF3E7', surface: '#FFFFFF', primary: '#B5341F', accent: '#E07A1F', text: '#241813', muted: '#7A5B49' },
  espressoCream:{ tone: 'dark', bg: '#171210', surface: '#221A16', primary: '#5A3A28', accent: '#D8B384', text: '#F6EEE4', muted: '#C3A992' },
  roastCopper: { tone: 'dark',  bg: '#14100E', surface: '#1F1815', primary: '#6E3B22', accent: '#C9743B', text: '#F3EBE1', muted: '#B99C86' },
  sageLinen:   { tone: 'light', bg: '#F4F1E9', surface: '#FFFFFF', primary: '#3E5540', accent: '#8A9A5B', text: '#20261F', muted: '#6B7268' },
  hopForest:   { tone: 'dark',  bg: '#0F140F', surface: '#171F17', primary: '#2E4A2A', accent: '#E0A83B', text: '#EEF2E7', muted: '#A7B39B' },
  steelAmber:  { tone: 'dark',  bg: '#101214', surface: '#191D20', primary: '#33403B', accent: '#E4A34A', text: '#EEF1F2', muted: '#9FA9AC' },
  smokeEmber:  { tone: 'dark',  bg: '#141010', surface: '#201817', primary: '#5A211A', accent: '#E2632E', text: '#F5EBE6', muted: '#B79A90' },
  butterCream: { tone: 'light', bg: '#FBF4E6', surface: '#FFFFFF', primary: '#7A4A24', accent: '#D79A3C', text: '#2A1D10', muted: '#7C6244' },
  rosePatisserie:{ tone:'light',bg: '#FBEEF0', surface: '#FFFFFF', primary: '#8C3A54', accent: '#D67892', text: '#2A1720', muted: '#836069' },
  charcoalTomato:{ tone:'dark', bg: '#131110', surface: '#1E1A18', primary: '#7A241A', accent: '#E24B33', text: '#F5EDE7', muted: '#B49C92' },
  basilCream:  { tone: 'light', bg: '#F3F5EC', surface: '#FFFFFF', primary: '#3F6B3A', accent: '#C0432B', text: '#1E2418', muted: '#66705E' },
  inkGold:     { tone: 'dark',  bg: '#0F1116', surface: '#181B22', primary: '#2A3140', accent: '#C8A24B', text: '#F1F0EC', muted: '#A0A2AC' },
  linenNoir:   { tone: 'light', bg: '#F5F3EE', surface: '#FFFFFF', primary: '#2C2A28', accent: '#9A7B4F', text: '#1C1B19', muted: '#6C6862' },
  midnightBlue:{ tone: 'dark',  bg: '#0D1017', surface: '#151A24', primary: '#1E3A5F', accent: '#5FA8D3', text: '#EDF2F7', muted: '#93A2B4' },
  plumHaze:    { tone: 'dark',  bg: '#14101A', surface: '#1E1826', primary: '#3E2A52', accent: '#B07CD6', text: '#F1ECF6', muted: '#A897B4' },
};

// Ordered, cuisine-appropriate candidate moods per subtype.
const SUBTYPE_MOODS = {
  mexican: ['chiliNoir', 'terracotta', 'agaveDusk', 'cantinaClay', 'smokeEmber'],
  coffee:  ['espressoCream', 'roastCopper', 'sageLinen', 'linenNoir', 'inkGold'],
  brewery: ['hopForest', 'steelAmber', 'inkGold', 'smokeEmber', 'midnightBlue'],
  bbq:     ['smokeEmber', 'steelAmber', 'charcoalTomato', 'roastCopper', 'inkGold'],
  bakery:  ['butterCream', 'rosePatisserie', 'sageLinen', 'linenNoir', 'espressoCream'],
  pizza:   ['charcoalTomato', 'basilCream', 'terracotta', 'smokeEmber', 'inkGold'],
  sushi:   ['inkGold', 'linenNoir', 'midnightBlue', 'sageLinen'],
  seafood: ['midnightBlue', 'steelAmber', 'inkGold'],
  diner: ['butterCream', 'linenNoir', 'roastCopper', 'charcoalTomato', 'steelAmber'],
  pub: ['steelAmber', 'hopForest', 'inkGold', 'smokeEmber', 'midnightBlue'],
  thai: ['agaveDusk', 'chiliNoir', 'terracotta', 'inkGold'],
  indian:  ['terracotta', 'chiliNoir', 'smokeEmber', 'inkGold'],
  vietnamese: ['sageLinen', 'linenNoir', 'inkGold', 'basilCream'],
  default: ['inkGold', 'linenNoir', 'midnightBlue', 'plumHaze', 'steelAmber', 'sageLinen'],
};

function buildFromMood(mood, seed) {
  // Small deterministic rotation so two venues on the same mood still differ,
  // bounded to keep the design coherent and readable.
  const hueDelta = ((seed % 25) - 12); // -12..+12 degrees
  const accentLight = mood.tone === 'light' ? ((seed >> 5) % 6) / 100 - 0.03 : ((seed >> 5) % 8) / 100 - 0.02;
  const accent = rotateColor(mood.accent, hueDelta, accentLight);
  const primary = rotateColor(mood.primary, Math.round(hueDelta * 0.6), 0);
  let muted = mood.muted;
  if (mood.tone === 'light') {
    muted = ensureMutedContrast(mood.muted, mood.bg);
  }
  return {
    bg: mood.bg,
    surface: mood.surface,
    primary,
    accent,
    text: mood.text,
    muted,
    line: rgba(accent, mood.tone === 'light' ? 0.28 : 0.2),
    tone: mood.tone,
    mood_source: 'engine',
  };
}

/** Keep body/muted text at ~4.5:1 against light backgrounds. */
function ensureMutedContrast(mutedHex, bgHex) {
  const m = hexToRgb(mutedHex);
  const b = hexToRgb(bgHex);
  if (!m || !b) return mutedHex;
  const lum = (c) => {
    const s = [c.r, c.g, c.b].map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  };
  let out = { ...m };
  let guard = 0;
  while (guard < 8 && (lum(b) + 0.05) / (lum(out) + 0.05) < 4.5) {
    out = {
      r: Math.max(0, Math.round(out.r * 0.82)),
      g: Math.max(0, Math.round(out.g * 0.82)),
      b: Math.max(0, Math.round(out.b * 0.82)),
    };
    guard += 1;
  }
  const toHex = (n) => n.toString(16).padStart(2, '0');
  return `#${toHex(out.r)}${toHex(out.g)}${toHex(out.b)}`;
}

function normalizeExtracted(extracted) {
  const accent = extracted.accent;
  const rgb = hexToRgb(extracted.bg);
  const tone = rgb && rgbToHsl(rgb).l > 0.5 ? 'light' : 'dark';
  return {
    bg: extracted.bg,
    surface: extracted.surface || rotateColor(extracted.bg, 0, tone === 'light' ? -0.03 : 0.04),
    primary: extracted.primary || rotateColor(accent, 12, tone === 'light' ? -0.15 : -0.1),
    accent,
    text: extracted.text || (tone === 'light' ? '#1B1A18' : '#F5F1EA'),
    muted: extracted.muted || (tone === 'light' ? '#6C6862' : '#B7ADA1'),
    line: extracted.line || rgba(accent, tone === 'light' ? 0.28 : 0.2),
    tone,
    mood_source: 'extracted',
  };
}

// Default accent colors shipped by website builders / CSS frameworks. When the
// extracted accent is one of these it isn't a real brand color — it's the
// platform's stock blue/link color — so we let the cuisine palette engine pick
// instead of theming an entire restaurant around Wix/Bootstrap blue.
const PLATFORM_DEFAULT_ACCENTS = new Set([
  // Bootstrap 4/5 theme colors
  '#007bff', '#0d6efd', '#6610f2', '#6f42c1', '#e83e8c', '#d63384',
  '#dc3545', '#fd7e14', '#ffc107', '#28a745', '#198754', '#20c997',
  '#17a2b8', '#0dcaf0', '#6c757d', '#343a40', '#adb5bd', '#0044cc',
  // Bootstrap 3 (still everywhere on restaurant ordering platforms)
  '#337ab7', '#428bca', '#a94442', '#8a6d3b', '#3c763d', '#31708f',
  '#5cb85c', '#5bc0de', '#f0ad4e', '#d9534f',
  // WordPress / Gutenberg core palette
  '#0693e3', '#006799', '#ff6900', '#fcb900', '#7bdcb5', '#00d084',
  '#8ed1fc', '#abb8c3', '#f78da7', '#cf2e2e', '#9b51e0',
  // Site builders and OS defaults
  '#116dff', // Wix
  '#3898ec', // Webflow
  '#0073e6',
  '#007aff', // iOS
  '#1a73e8', // Google/Material
  '#2997ff',
]);

function isFrameworkDefault(color) {
  return PLATFORM_DEFAULT_ACCENTS.has(String(color || '').toLowerCase());
}

function hueOf(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToHsl(rgb).h : null;
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * An accent has to actually read as a brand color. A near-grey drains the whole
 * theme, and a near-black or near-white accent disappears against the base.
 */
function isUsableAccent(hex) {
  const value = String(hex || '').toLowerCase();
  if (!value || isFrameworkDefault(value)) return false;
  const rgb = hexToRgb(value);
  if (!rgb) return false;
  const { s, l } = rgbToHsl(rgb);
  return s >= 0.15 && l >= 0.12 && l <= 0.92;
}

/** Accent + primary drawn from the cuisine moods that match the venue's tone. */
function moodAccentFor(subtype, tone, seed) {
  const keys = SUBTYPE_MOODS[subtype] || SUBTYPE_MOODS.default;
  const matching = keys.map((k) => MOODS[k]).filter((m) => m && m.tone === tone);
  const pool = matching.length ? matching : keys.map((k) => MOODS[k]).filter(Boolean);
  const mood = pool[seed % pool.length] || MOODS.inkGold;
  const hueDelta = (seed % 25) - 12;
  return {
    accent: rotateColor(mood.accent, hueDelta, 0),
    primary: rotateColor(mood.primary, Math.round(hueDelta * 0.6), 0),
  };
}

/**
 * @returns palette with bg/surface/primary/accent/text/muted/line (+tone, mood_source)
 */
function classifySwatch(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const { h, s, l } = rgbToHsl(rgb);
  if ((l > 0.85 && s < 0.58) || (l > 0.72 && h >= 28 && h <= 55 && s < 0.52)) return 'paper';
  if (h >= 12 && h <= 50 && s >= 0.18 && l >= 0.12 && l <= 0.48) return 'brown';
  if (h >= 32 && h <= 62 && s >= 0.32 && l >= 0.38 && l <= 0.78) return 'gold';
  if (isUsableAccent(hex)) return 'accent';
  return null;
}

function composeFromSourceColors(colors, subtype) {
  const list = (Array.isArray(colors) ? colors : []).filter(Boolean);
  const paper = list.find((c) => classifySwatch(c) === 'paper');
  const brown = list.find((c) => classifySwatch(c) === 'brown');
  const gold = list.find((c) => classifySwatch(c) === 'gold');
  if (paper && (brown || gold)) {
    const primary = brown || rotateColor(gold, -16, -0.2);
    const accent = gold || rotateColor(brown, 18, 0.14);
    return normalizeExtracted({
      bg: paper,
      surface: '#FFFFFF',
      primary,
      accent,
      text: '#241813',
      muted: '#7A5B49',
    });
  }
  if ((subtype === 'diner' || subtype === 'bakery') && (brown || gold)) {
    const base = MOODS.butterCream;
    return normalizeExtracted({
      bg: base.bg,
      surface: base.surface,
      primary: brown || base.primary,
      accent: gold || base.accent,
      text: base.text,
      muted: base.muted,
    });
  }
  return null;
}

function resolvePalette({
  subtype,
  businessName,
  salt = '',
  extracted = {},
  sourceColors = [],
  thirdParty = false,
  usedGemini = false,
}) {
  const colors = Array.isArray(sourceColors) ? sourceColors : [];
  const accentUsable = isUsableAccent(extracted.accent);
  const hasBase = !!extracted.bg && !!hexToRgb(extracted.bg);
  const seed = hashSeed(`${businessName}::palette::${subtype}::${salt}`);
  const preferLight =
    thirdParty &&
    (subtype === 'diner' || subtype === 'bakery' || subtype === 'coffee') &&
    subtype !== 'seafood';
  const geminiVenue = usedGemini && accentUsable && hasBase;

  // Marketplace pages (Order.com, Hubbiz) paint their own chrome orange/cream —
  // never treat that as the restaurant's brand colors.
  if (thirdParty && subtype === 'seafood') {
    const moods = SUBTYPE_MOODS.seafood || SUBTYPE_MOODS.default;
    const mood = MOODS[moods[seed % moods.length]] || MOODS.midnightBlue;
    return { ...buildFromMood(mood, seed), mood_source: 'seafood-third-party' };
  }

  if ((!thirdParty || geminiVenue) && accentUsable && hasBase) {
    const pal = normalizeExtracted(extracted);
    if (geminiVenue && thirdParty) pal.mood_source = 'gemini-venue';
    return pal;
  }

  const venueTheme = !thirdParty ? composeFromSourceColors(colors, subtype) : null;
  if (venueTheme) {
    return { ...venueTheme, mood_source: 'venue-swatches' };
  }

  if (thirdParty || (!accentUsable && !hasBase)) {
    const moods = SUBTYPE_MOODS[subtype] || SUBTYPE_MOODS.default;
    const lightKeys = moods.filter((k) => MOODS[k] && MOODS[k].tone === 'light');
    const darkKeys = moods.filter((k) => MOODS[k] && MOODS[k].tone === 'dark');
    // Aggregator chrome is usually light/cream — prefer dark cuisine moods so
    // body copy stays readable on the generated site.
    const pool =
      preferLight && lightKeys.length
        ? lightKeys
        : darkKeys.length
          ? darkKeys
          : moods;
    const mood = MOODS[pool[seed % pool.length]] || MOODS.midnightBlue;
    return buildFromMood(mood, seed);
  }

  // Several stock colors together mean the page is wearing the framework's
  // palette, not its own. Salvaging the "next" color off that list just swaps
  // Bootstrap blue for Bootstrap red, so nothing on it can be trusted.
  const stockPalette = colors.filter((c) => isFrameworkDefault(c)).length >= 2;

  if (!accentUsable && hasBase && !stockPalette) {
    // A builder's blue usually appears in several shades, so a candidate in the
    // rejected color's hue family is the same chrome wearing a different tint.
    const rejectedHue = hueOf(extracted.accent);
    const salvaged = colors.find((c) => {
      if (!isUsableAccent(c)) return false;
      const hue = hueOf(c);
      if (rejectedHue === null || hue === null) return true;
      return hueDistance(hue, rejectedHue) >= 25;
    });
    if (salvaged) {
      return normalizeExtracted({ ...extracted, accent: salvaged, primary: '' });
    }
  }

  // Only the accent was unusable. Keep the base the venue already reads as and
  // swap in a cuisine accent: a taqueria whose one scraped colour was Bootstrap
  // blue was being sent to a whole different mood, which flipped a dark site to
  // cream. Losing one colour should not repaint the site.
  if (hasBase) {
    const tone = rgbToHsl(hexToRgb(extracted.bg)).l > 0.5 ? 'light' : 'dark';
    const { accent, primary } = moodAccentFor(subtype, tone, seed);
    return {
      bg: extracted.bg,
      surface: extracted.surface || rotateColor(extracted.bg, 0, tone === 'light' ? -0.03 : 0.04),
      primary,
      accent,
      text: extracted.text || (tone === 'light' ? '#1B1A18' : '#F5F1EA'),
      muted: extracted.muted || (tone === 'light' ? '#6C6862' : '#B7ADA1'),
      line: rgba(accent, tone === 'light' ? 0.28 : 0.2),
      tone,
      mood_source: 'extracted-base',
    };
  }

  const moods = SUBTYPE_MOODS[subtype] || SUBTYPE_MOODS.default;
  const mood = MOODS[moods[seed % moods.length]] || MOODS.inkGold;
  return buildFromMood(mood, seed);
}

module.exports = {
  resolvePalette,
  rotateColor,
  hashSeed,
  isUsableAccent,
  PLATFORM_DEFAULT_ACCENTS,
  MOODS,
  SUBTYPE_MOODS,
};
