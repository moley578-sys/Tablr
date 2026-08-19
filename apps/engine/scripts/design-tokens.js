/**
 * Design token engine.
 *
 * Emits the full `:root` custom-property surface for a generated site: a fluid
 * modular type scale, a spacing rhythm, an elevation ramp, a radius family, and
 * motion tokens. Everything is derived from the resolved layout tokens and a
 * typography persona so two venues on the same layout still read differently.
 *
 * Only this module knows how tokens are computed — CSS consumes the variables,
 * never the raw numbers.
 */

'use strict';

function round(n, places = 3) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/**
 * Linear interpolation between a small-viewport and large-viewport size,
 * expressed as a single clamp() so type resizes smoothly instead of snapping at
 * breakpoints.
 */
function fluid(minPx, maxPx, minVw = 390, maxVw = 1320) {
  if (Math.abs(maxPx - minPx) < 0.01) return `${round(maxPx, 2)}px`;
  const slope = (maxPx - minPx) / (maxVw - minVw);
  const intercept = minPx - slope * minVw;
  return `clamp(${round(minPx, 2)}px, ${round(intercept, 2)}px + ${round(slope * 100, 3)}vw, ${round(maxPx, 2)}px)`;
}

/**
 * Typography personas. These control *treatment* (case, tracking, weight,
 * optical line-height, scale ratio) independently of the typeface pairing, so
 * the same font pair can present as a quiet editorial page or a loud poster.
 */
const TYPE_PERSONAS = {
  'display-tight': {
    label: 'Tight display',
    ratio: 1.28,
    ratioSmall: 1.16,
    baseMin: 16,
    baseMax: 17,
    headingCase: 'none',
    headingTracking: '-0.035em',
    headingWeight: '700',
    headingLeading: '0.98',
    kickerCase: 'uppercase',
    kickerTracking: '0.14em',
    kickerWeight: '600',
    bodyLeading: '1.6',
    measure: '64ch',
  },
  'editorial-caps': {
    label: 'Editorial caps',
    ratio: 1.25,
    ratioSmall: 1.14,
    baseMin: 16,
    baseMax: 17,
    headingCase: 'uppercase',
    headingTracking: '0.01em',
    headingWeight: '600',
    headingLeading: '1.02',
    kickerCase: 'uppercase',
    kickerTracking: '0.22em',
    kickerWeight: '600',
    bodyLeading: '1.68',
    measure: '68ch',
  },
  'poster-condensed': {
    label: 'Poster condensed',
    ratio: 1.36,
    ratioSmall: 1.18,
    baseMin: 16,
    baseMax: 18,
    headingCase: 'uppercase',
    headingTracking: '-0.005em',
    headingWeight: '700',
    headingLeading: '0.92',
    kickerCase: 'uppercase',
    kickerTracking: '0.18em',
    kickerWeight: '700',
    bodyLeading: '1.62',
    measure: '62ch',
  },
  'serif-elegant': {
    label: 'Elegant serif',
    ratio: 1.22,
    ratioSmall: 1.13,
    baseMin: 16,
    baseMax: 18,
    headingCase: 'none',
    headingTracking: '-0.012em',
    headingWeight: '500',
    headingLeading: '1.06',
    kickerCase: 'uppercase',
    kickerTracking: '0.2em',
    kickerWeight: '500',
    bodyLeading: '1.72',
    measure: '66ch',
  },
  'grotesk-modern': {
    label: 'Modern grotesk',
    ratio: 1.26,
    ratioSmall: 1.15,
    baseMin: 16,
    baseMax: 17,
    headingCase: 'none',
    headingTracking: '-0.028em',
    headingWeight: '600',
    headingLeading: '1.0',
    kickerCase: 'uppercase',
    kickerTracking: '0.12em',
    kickerWeight: '600',
    bodyLeading: '1.65',
    measure: '65ch',
  },
  'humanist-soft': {
    label: 'Soft humanist',
    ratio: 1.2,
    ratioSmall: 1.12,
    baseMin: 16,
    baseMax: 17,
    headingCase: 'none',
    headingTracking: '-0.008em',
    headingWeight: '600',
    headingLeading: '1.12',
    kickerCase: 'uppercase',
    kickerTracking: '0.14em',
    kickerWeight: '600',
    bodyLeading: '1.7',
    measure: '68ch',
  },
  'minimal-quiet': {
    label: 'Quiet minimal',
    ratio: 1.18,
    ratioSmall: 1.11,
    baseMin: 16,
    baseMax: 18,
    headingCase: 'none',
    headingTracking: '-0.02em',
    headingWeight: '500',
    headingLeading: '1.14',
    kickerCase: 'uppercase',
    kickerTracking: '0.26em',
    kickerWeight: '500',
    bodyLeading: '1.75',
    measure: '60ch',
  },
};

const DEFAULT_PERSONA = 'grotesk-modern';

/** Section rhythm and gutters per density keyword from the layout preset. */
const DENSITY_RHYTHM = {
  airy: { sectionMin: 64, sectionMax: 148, gutterMin: 20, gutterMax: 40, stackScale: 1.15 },
  spacious: { sectionMin: 60, sectionMax: 136, gutterMin: 20, gutterMax: 38, stackScale: 1.1 },
  visual: { sectionMin: 54, sectionMax: 120, gutterMin: 18, gutterMax: 36, stackScale: 1.05 },
  comfortable: { sectionMin: 52, sectionMax: 112, gutterMin: 18, gutterMax: 34, stackScale: 1 },
  balanced: { sectionMin: 48, sectionMax: 104, gutterMin: 18, gutterMax: 32, stackScale: 1 },
  bold: { sectionMin: 44, sectionMax: 116, gutterMin: 16, gutterMax: 34, stackScale: 0.96 },
  cozy: { sectionMin: 40, sectionMax: 92, gutterMin: 16, gutterMax: 28, stackScale: 0.92 },
};

/** Type scale steps. `n1`/`n2` are the sub-body sizes (captions, labels). */
const SCALE_STEPS = [
  ['n2', -2],
  ['n1', -1],
  ['0', 0],
  ['1', 1],
  ['2', 2],
  ['3', 3],
  ['4', 4],
  ['5', 5],
  ['6', 6],
];

const MIN_LEGIBLE_PX = 12.5;

function buildTypeScale(persona) {
  // Stepping *down* uses a softened ratio: a display ratio like 1.36 applied
  // below the body size shrinks captions into illegibility.
  const soften = (ratio) => 1 + (ratio - 1) * 0.5;
  const vars = [];
  for (const [name, step] of SCALE_STEPS) {
    const ratio = step < 0 ? soften(persona.ratio) : persona.ratio;
    const ratioSmall = step < 0 ? soften(persona.ratioSmall) : persona.ratioSmall;
    const a = persona.baseMin * ratioSmall ** step;
    const b = persona.baseMax * ratio ** step;
    // Sub-body steps can compute a mobile size above the desktop size; order
    // the pair so clamp() always receives a valid min/max.
    const lo = Math.max(MIN_LEGIBLE_PX, Math.min(a, b));
    const hi = Math.max(lo, Math.max(a, b));
    vars.push([`--step-${name}`, fluid(lo, hi)]);
  }
  return vars;
}

function buildSpaceScale(rhythm) {
  const base = 4;
  const steps = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24];
  // Whole pixels only: fractional padding renders hairline borders blurry.
  return steps.map((n) => [
    `--space-${n}`,
    `${Math.max(2, Math.round(base * n * rhythm.stackScale))}px`,
  ]);
}

function parsePx(value, fallback) {
  const n = parseFloat(String(value || ''));
  return Number.isFinite(n) ? n : fallback;
}

function buildRadiusFamily(baseRadius) {
  const base = parsePx(baseRadius, 14);
  // Sharp layouts (small base radius) stay sharp all the way up the ramp
  // instead of getting an incongruent pill on large surfaces.
  return [
    ['--radius-xs', `${round(Math.max(2, base * 0.28), 1)}px`],
    ['--radius-sm', `${round(Math.max(3, base * 0.5), 1)}px`],
    ['--radius-md', `${round(base, 1)}px`],
    ['--radius-lg', `${round(base * 1.5, 1)}px`],
    ['--radius-xl', `${round(base * 2.1, 1)}px`],
    ['--radius-pill', '999px'],
  ];
}

/**
 * Layered elevation. Each level pairs a tight contact shadow with a wider
 * ambient one — the single-shadow look is the giveaway of a template.
 */
function buildElevation(tone) {
  const dark = tone !== 'light';
  const shade = dark ? '0, 0, 0' : '17, 20, 24';
  const [contact, ambient, deep] = dark ? [0.34, 0.28, 0.24] : [0.1, 0.08, 0.06];
  const a = (n) => round(n, 3);
  return [
    ['--shadow-0', 'none'],
    ['--shadow-1', `0 1px 2px rgba(${shade}, ${a(contact * 0.6)}), 0 2px 8px -2px rgba(${shade}, ${a(ambient * 0.7)})`],
    ['--shadow-2', `0 2px 4px rgba(${shade}, ${a(contact * 0.55)}), 0 10px 24px -6px rgba(${shade}, ${a(ambient)})`],
    ['--shadow-3', `0 4px 8px rgba(${shade}, ${a(contact * 0.5)}), 0 22px 48px -12px rgba(${shade}, ${a(ambient * 1.1)})`],
    ['--shadow-4', `0 8px 16px rgba(${shade}, ${a(contact * 0.45)}), 0 40px 80px -20px rgba(${shade}, ${a(deep * 1.6)})`],
    ['--shadow-glow', '0 12px 40px -8px color-mix(in srgb, var(--accent) 45%, transparent)'],
  ];
}

const MOTION_TOKENS = [
  ['--ease-out', 'cubic-bezier(0.22, 1, 0.36, 1)'],
  ['--ease-in-out', 'cubic-bezier(0.65, 0, 0.35, 1)'],
  ['--ease-spring', 'cubic-bezier(0.34, 1.56, 0.64, 1)'],
  ['--dur-fast', '140ms'],
  ['--dur-base', '240ms'],
  ['--dur-slow', '420ms'],
];

/**
 * Interaction personalities. Hover feedback is a design axis like type or
 * layout: the same card should feel different on a poster-loud taqueria and a
 * quiet minimal cafe. CSS reads these tokens; the `fx-*` body class picks which
 * *kind* of feedback is drawn.
 */
const INTERACTION_PERSONAS = {
  lift: { lift: '-4px', liftStrong: '-7px', press: '1px', scale: '1.015', mediaScale: '1.06', dur: '240ms' },
  sweep: { lift: '-2px', liftStrong: '-3px', press: '1px', scale: '1.006', mediaScale: '1.04', dur: '300ms' },
  frame: { lift: '-2px', liftStrong: '-4px', press: '1px', scale: '1.0', mediaScale: '1.03', dur: '200ms' },
  glow: { lift: '-3px', liftStrong: '-6px', press: '2px', scale: '1.012', mediaScale: '1.08', dur: '280ms' },
  tilt: { lift: '-5px', liftStrong: '-9px', press: '2px', scale: '1.02', mediaScale: '1.1', dur: '340ms' },
};

const DEFAULT_INTERACTION = 'lift';

function resolveInteraction(name) {
  return INTERACTION_PERSONAS[name] || INTERACTION_PERSONAS[DEFAULT_INTERACTION];
}

function buildInteractionTokens(name) {
  const fx = resolveInteraction(name);
  return [
    ['--hover-lift', fx.lift],
    ['--hover-lift-strong', fx.liftStrong],
    ['--hover-press', fx.press],
    ['--hover-scale', fx.scale],
    ['--media-zoom', fx.mediaScale],
    ['--dur-hover', fx.dur],
  ];
}

/** sRGB relative luminance, used to choose readable text on a brand colour. */
function luminance(hex) {
  const m = String(hex || '').trim().replace(/^#/, '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const channel = (v) => {
    const c = parseInt(v, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(full.slice(0, 2)) +
    0.7152 * channel(full.slice(2, 4)) +
    0.0722 * channel(full.slice(4, 6))
  );
}

/**
 * Semantic colours derived from the brand accent so every component tints from
 * one source instead of each surface inventing its own mix. `--on-accent` is
 * computed rather than assumed: a pale brand colour needs dark text on it, and
 * hardcoding `var(--bg)` produced unreadable buttons on light palettes.
 */
function buildThemeColors(palette, tone) {
  const accentLum = luminance(palette.accent);
  const primaryLum = luminance(palette.primary);
  const onAccent = accentLum === null ? 'var(--bg)' : accentLum > 0.45 ? '#10131a' : '#ffffff';
  const onPrimary = primaryLum === null ? 'var(--bg)' : primaryLum > 0.45 ? '#10131a' : '#ffffff';
  const dark = tone !== 'light';
  return [
    ['--on-accent', onAccent],
    ['--on-primary', onPrimary],
    ['--accent-soft', 'color-mix(in srgb, var(--accent) 14%, transparent)'],
    ['--accent-veil', 'color-mix(in srgb, var(--accent) 7%, transparent)'],
    ['--accent-tint', `color-mix(in srgb, var(--accent) ${dark ? 12 : 9}%, var(--surface))`],
    ['--accent-hover', `color-mix(in srgb, var(--accent) 86%, ${dark ? '#fff' : '#000'})`],
    ['--accent-line', 'color-mix(in srgb, var(--accent) 42%, transparent)'],
    ['--surface-raised', `color-mix(in srgb, var(--surface) 92%, var(--text))`],
    ['--surface-sunken', `color-mix(in srgb, var(--bg) 92%, var(--text))`],
    ['--line-hover', 'color-mix(in srgb, var(--text) 26%, transparent)'],
    ['--scrim', `color-mix(in srgb, ${dark ? '#000' : '#0b0d12'} 72%, transparent)`],
  ];
}

function resolvePersona(name) {
  return TYPE_PERSONAS[name] || TYPE_PERSONAS[DEFAULT_PERSONA];
}

/**
 * Build the complete `:root` declaration list for a site.
 *
 * @param {object} input
 * @param {object} input.palette   resolved palette (bg/surface/primary/accent/text/muted/line)
 * @param {object} input.fonts     { heading, body }
 * @param {object} input.tokens    layout preset tokens { radius, maxw, density }
 * @param {string} input.persona   typography persona id
 * @param {string} input.tone      'light' | 'dark'
 * @returns {string} newline-joined `--name: value;` declarations, indented
 */
function buildTokenDeclarations({
  palette = {},
  fonts = {},
  tokens = {},
  persona,
  tone = 'dark',
  interaction,
}) {
  const p = resolvePersona(persona);
  const rhythm = DENSITY_RHYTHM[tokens.density] || DENSITY_RHYTHM.balanced;
  const radius = tokens.radius || '14px';

  const decls = [
    ['--bg', palette.bg],
    ['--surface', palette.surface],
    ['--primary', palette.primary],
    ['--accent', palette.accent],
    ['--text', palette.text],
    ['--muted', palette.muted],
    ['--line', palette.line],
    ...buildThemeColors(palette, tone),
    ['--font-heading', `'${fonts.heading}', system-ui, sans-serif`],
    ['--font-body', `'${fonts.body}', system-ui, sans-serif`],
    ['--maxw', tokens.maxw || '1180px'],
    ['--radius', radius],
    ['--density', tokens.density || 'balanced'],
    ...buildRadiusFamily(radius),
    ...buildTypeScale(p),
    ['--leading-heading', p.headingLeading],
    ['--leading-body', p.bodyLeading],
    ['--tracking-heading', p.headingTracking],
    ['--tracking-kicker', p.kickerTracking],
    ['--weight-heading', p.headingWeight],
    ['--weight-kicker', p.kickerWeight],
    ['--case-heading', p.headingCase],
    ['--case-kicker', p.kickerCase],
    ['--measure', p.measure],
    ...buildSpaceScale(rhythm),
    ['--section-y', fluid(rhythm.sectionMin, rhythm.sectionMax)],
    ['--gutter', fluid(rhythm.gutterMin, rhythm.gutterMax)],
    ['--rule', '1px solid color-mix(in srgb, var(--text) 12%, transparent)'],
    ['--rule-strong', '1px solid color-mix(in srgb, var(--text) 22%, transparent)'],
    ['--ring', '0 0 0 2px var(--bg), 0 0 0 4px var(--accent)'],
    ...buildElevation(tone),
    ...MOTION_TOKENS,
    ...buildInteractionTokens(interaction),
  ];

  return decls
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => `            ${name}: ${value};`)
    .join('\n');
}

module.exports = {
  TYPE_PERSONAS,
  DEFAULT_PERSONA,
  DENSITY_RHYTHM,
  INTERACTION_PERSONAS,
  DEFAULT_INTERACTION,
  buildTokenDeclarations,
  resolvePersona,
  resolveInteraction,
  luminance,
  fluid,
};
