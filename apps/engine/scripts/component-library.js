/**
 * Component library — the shared storage center for UI structures.
 *
 * Every entry is a pure render function returning HTML that leans on the token
 * surface in `design-tokens.js` and the `ui-*` styles in
 * `templates/master-site/components.css`. Page builders in `generate.js` should
 * compose these instead of hand-rolling markup, so structural quality is fixed
 * in one place rather than re-invented per section.
 *
 * Conventions:
 *   - Class prefix `ui-` so nothing collides with the legacy `site.css` layer.
 *   - Every component is inert without JS unless explicitly noted.
 *   - Renderers escape their own text; callers pass plain strings.
 *   - Any component handed empty/insufficient data returns '' rather than an
 *     empty shell, so callers can concatenate freely.
 */

'use strict';

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function attrs(map = {}) {
  return Object.entries(map)
    .filter(([, v]) => v !== undefined && v !== null && v !== false && v !== '')
    .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(v)}"`))
    .join('');
}

function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

const ICONS = {
  arrow:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h9M8.5 4l4 4-4 4"/></svg>',
  phone:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2.5 7 5 5.6 6.6a8 8 0 0 0 3.8 3.8L11 9l2.5 1.5v2A1.5 1.5 0 0 1 12 14 10.5 10.5 0 0 1 2 4a1.5 1.5 0 0 1 1.5-1.5z"/></svg>',
  pin: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14s5-4.2 5-8A5 5 0 0 0 3 6c0 3.8 5 8 5 8z"/><circle cx="8" cy="6" r="1.8"/></svg>',
  clock:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.6V8l2.4 1.6"/></svg>',
  chevron:
    '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
};

function icon(name) {
  return ICONS[name] || '';
}

/* ------------------------------------------------------------------ atoms */

/**
 * Kicker — a hairline rule plus a tracked label. Sharper section-opener than a
 * pill badge, and it reads as intentional typography rather than decoration.
 */
function kicker({ label, tone = 'accent', extraClass = '' } = {}) {
  if (!label) return '';
  return `<p class="${cx('ui-kicker', tone === 'muted' && 'ui-kicker--muted', extraClass)}"><span class="ui-kicker-rule" aria-hidden="true"></span>${esc(label)}</p>`;
}

/**
 * Button — one element, four visual weights. Ships with a focus-visible ring
 * and an optional trailing icon that nudges on hover.
 */
function button({
  label,
  href,
  variant = 'solid',
  size = 'md',
  iconName = '',
  type = 'button',
  extraClass = '',
  ...rest
} = {}) {
  if (!label) return '';
  const cls = cx('ui-btn', `ui-btn--${variant}`, `ui-btn--${size}`, iconName && 'ui-btn--has-icon', extraClass);
  const inner = `<span>${esc(label)}</span>${iconName ? icon(iconName) : ''}`;
  if (href) return `<a class="${cls}" href="${esc(href)}"${attrs(rest)}>${inner}</a>`;
  return `<button class="${cls}" type="${esc(type)}"${attrs(rest)}>${inner}</button>`;
}

/** Compact status/label chip. */
function badge({ label, tone = 'neutral' } = {}) {
  if (!label) return '';
  return `<span class="ui-badge ui-badge--${esc(tone)}">${esc(label)}</span>`;
}

/** Hairline divider, optionally interrupted by a centered label. */
function rule({ label = '' } = {}) {
  if (!label) return '<hr class="ui-rule">';
  return `<div class="ui-rule-labeled" role="separator"><span>${esc(label)}</span></div>`;
}

/** Price rendered with tabular figures so columns align across rows. */
function price({ value, prefix = '$', note = '' } = {}) {
  if (value === undefined || value === null || value === '') return '';
  const shown = String(value).trim().startsWith(prefix) ? String(value).trim() : `${prefix}${value}`;
  return `<span class="ui-price">${esc(shown)}${note ? `<small>${esc(note)}</small>` : ''}</span>`;
}

/* -------------------------------------------------------------- structure */

/**
 * Section header — the single opener for every section.
 * `align: 'split'` puts the title left and the lede right on a shared baseline,
 * which is the layout that most separates a designed page from a stacked one.
 */
function sectionHeader({
  kicker: kickerLabel = '',
  title,
  lede = '',
  align = 'stack',
  index = '',
  actions = '',
} = {}) {
  if (!title) return '';
  const body = lede ? `<p class="ui-section-lede">${esc(lede)}</p>` : '';
  const idx = index ? `<span class="ui-section-index" aria-hidden="true">${esc(index)}</span>` : '';
  return `<header class="ui-section-head ui-section-head--${esc(align)}">
  <div class="ui-section-head-lead">
    ${idx}${kicker({ label: kickerLabel })}
    <h2 class="ui-section-title">${esc(title)}</h2>
  </div>
  ${body || actions ? `<div class="ui-section-head-aside">${body}${actions ? `<div class="ui-section-actions">${actions}</div>` : ''}</div>` : ''}
</header>`;
}

/**
 * Bento grid — asymmetric tiles on a 6-column bed. Tiles declare their own
 * span, and the grid degrades to a single column on narrow screens.
 */
function bentoGrid({ tiles = [] } = {}) {
  const cells = tiles.filter((t) => t && t.content);
  if (!cells.length) return '';
  return `<div class="ui-bento">
  ${cells
    .map(
      (t) =>
        `<div class="ui-bento-tile" data-span="${esc(t.span || 3)}"${t.tall ? ' data-tall="1"' : ''}>${t.content}</div>`,
    )
    .join('\n  ')}
</div>`;
}

/**
 * Split feature — media on one side, copy on the other. The media column can
 * stick while the copy scrolls, which is the cheapest way to make a long
 * section feel authored.
 */
function splitFeature({ media = '', body = '', reverse = false, sticky = false } = {}) {
  if (!media && !body) return '';
  return `<div class="${cx('ui-split', reverse && 'ui-split--reverse', sticky && 'ui-split--sticky')}">
  ${media ? `<div class="ui-split-media">${media}</div>` : ''}
  ${body ? `<div class="ui-split-body">${body}</div>` : ''}
</div>`;
}

/**
 * Marquee — seamless ticker built from a duplicated track. Pauses on hover and
 * freezes entirely under `prefers-reduced-motion`.
 */
function marquee({ items = [], speed = 'normal' } = {}) {
  const list = items.map((i) => String(i || '').trim()).filter(Boolean);
  if (list.length < 2) return '';
  const run = list
    .map((i) => `<span class="ui-marquee-item">${esc(i)}</span>`)
    .join('<span class="ui-marquee-dot" aria-hidden="true"></span>');
  return `<div class="ui-marquee" data-speed="${esc(speed)}">
  <div class="ui-marquee-track">
    <div class="ui-marquee-run">${run}</div>
    <div class="ui-marquee-run" aria-hidden="true">${run}</div>
  </div>
</div>`;
}

/**
 * Rail — horizontal snap scroller with edge fades. Keyboard and trackpad
 * friendly without any JS.
 */
function rail({ items = [], label = '' } = {}) {
  const cells = items.filter(Boolean);
  if (!cells.length) return '';
  return `<div class="ui-rail"${label ? ` role="group" aria-label="${esc(label)}"` : ''}>
  <div class="ui-rail-track">
    ${cells.map((c) => `<div class="ui-rail-cell">${c}</div>`).join('\n    ')}
  </div>
</div>`;
}

/* ---------------------------------------------------------------- content */

/** Oversized numeral with a tracked caption. */
function statBlock({ value, label, note = '' } = {}) {
  if (!value || !label) return '';
  return `<div class="ui-stat">
  <span class="ui-stat-value">${esc(value)}</span>
  <span class="ui-stat-label">${esc(label)}</span>
  ${note ? `<span class="ui-stat-note">${esc(note)}</span>` : ''}
</div>`;
}

/** Pull quote with hanging punctuation and an optional attribution. */
function pullQuote({ quote, cite = '' } = {}) {
  if (!quote) return '';
  return `<figure class="ui-quote">
  <blockquote>${esc(quote)}</blockquote>
  ${cite ? `<figcaption>${esc(cite)}</figcaption>` : ''}
</figure>`;
}

/** Accordion built on native `<details>`, so it works with JS disabled. */
function accordion({ items = [], name = '' } = {}) {
  const rows = items.filter((i) => i && i.q && i.a);
  if (!rows.length) return '';
  return `<div class="ui-accordion">
  ${rows
    .map(
      (r) => `<details class="ui-accordion-item"${name ? ` name="${esc(name)}"` : ''}>
    <summary><span>${esc(r.q)}</span>${icon('chevron')}</summary>
    <div class="ui-accordion-body"><p>${esc(r.a)}</p></div>
  </details>`,
    )
    .join('\n  ')}
</div>`;
}

/**
 * Media card — ratio-locked image with a gradient scrim so overlaid text stays
 * legible regardless of the photo behind it.
 */
function mediaCard({
  image = '',
  alt = '',
  title,
  meta = '',
  body = '',
  href = '',
  ratio = '4/3',
  overlay = false,
  footer = '',
  extraClass = '',
  rawAttrs = '',
  role = '',
  tabindex = '',
} = {}) {
  if (!title && !image) return '';
  const media = image
    ? `<div class="ui-card-media" style="--ratio:${esc(ratio)}">
    <img src="${esc(image)}" alt="${esc(alt || title || '')}" loading="lazy" decoding="async">
    ${overlay ? '<span class="ui-card-scrim" aria-hidden="true"></span>' : ''}
  </div>`
    : '';
  const content = `<div class="ui-card-body">
    ${meta ? `<span class="ui-card-meta">${esc(meta)}</span>` : ''}
    ${title ? `<h3 class="ui-card-title">${esc(title)}</h3>` : ''}
    ${body ? `<p class="ui-card-text">${esc(body)}</p>` : ''}
    ${footer ? `<div class="ui-card-footer">${footer}</div>` : ''}
  </div>`;
  const inner = overlay ? `${media}<div class="ui-card-overlay">${content}</div>` : `${media}${content}`;
  const cls = cx('ui-card', overlay && 'ui-card--overlay', href && 'ui-card--link', extraClass);
  const interactionAttrs = `${role ? ` role="${esc(role)}"` : ''}${tabindex !== '' ? ` tabindex="${esc(tabindex)}"` : ''}${rawAttrs}`;
  if (href) {
    return `<article class="${cls}"${interactionAttrs}><a class="ui-card-hit" href="${esc(href)}" aria-label="${esc(title || alt)}"></a>${inner}</article>`;
  }
  return `<article class="${cls}"${interactionAttrs}>${inner}</article>`;
}

/**
 * List row — the classic printed-menu row: name and price pinned to opposite
 * edges with leader dots between them.
 */
function listRow({
  name,
  desc = '',
  price: priceValue = '',
  tags = [],
  trailing = '',
  extraClass = '',
  rawAttrs = '',
  role = '',
  tabindex = '',
} = {}) {
  if (!name) return '';
  const chips = (tags || []).filter(Boolean).map((t) => badge({ label: t })).join('');
  return `<article class="${cx('ui-row', extraClass)}"${role ? ` role="${esc(role)}"` : ''}${tabindex !== '' ? ` tabindex="${esc(tabindex)}"` : ''}${rawAttrs}>
  <div class="ui-row-head">
    <span class="ui-row-name">${esc(name)}</span>
    <span class="ui-row-leader" aria-hidden="true"></span>
    ${priceValue ? price({ value: priceValue }) : ''}
  </div>
  ${desc ? `<p class="ui-row-desc">${esc(desc)}</p>` : ''}
  ${chips ? `<div class="ui-row-tags">${chips}</div>` : ''}
  ${trailing ? `<div class="ui-row-trailing">${trailing}</div>` : ''}
</article>`;
}

/** Key/value grid for facts like hours, address, and phone. */
function infoGrid({ entries = [] } = {}) {
  const rows = entries.filter((e) => e && e.label && e.value);
  if (!rows.length) return '';
  return `<dl class="ui-info">
  ${rows
    .map(
      (e) => `<div class="ui-info-row">
    <dt>${e.iconName ? icon(e.iconName) : ''}${esc(e.label)}</dt>
    <dd>${e.html || esc(e.value)}</dd>
  </div>`,
    )
    .join('\n  ')}
</dl>`;
}

/** Numbered steps for processes like ordering or booking. */
function stepList({ steps = [] } = {}) {
  const rows = steps.filter((s) => s && s.title);
  if (rows.length < 2) return '';
  return `<ol class="ui-steps">
  ${rows
    .map(
      (s) => `<li class="ui-step">
    <h4 class="ui-step-title">${esc(s.title)}</h4>
    ${s.body ? `<p class="ui-step-body">${esc(s.body)}</p>` : ''}
  </li>`,
    )
    .join('\n  ')}
</ol>`;
}

/** Full-width closing call to action. */
function ctaBanner({ kicker: kickerLabel = '', title, body = '', actions = '' } = {}) {
  if (!title) return '';
  return `<div class="ui-cta">
  <div class="ui-cta-copy">
    ${kicker({ label: kickerLabel })}
    <h2 class="ui-cta-title">${esc(title)}</h2>
    ${body ? `<p class="ui-cta-body">${esc(body)}</p>` : ''}
  </div>
  ${actions ? `<div class="ui-cta-actions">${actions}</div>` : ''}
</div>`;
}

/** Ratio-locked figure with an optional caption. */
function figureFrame({ image, alt = '', caption = '', ratio = '3/2', extraClass = '' } = {}) {
  if (!image) return '';
  const cls = ['ui-figure', extraClass].filter(Boolean).join(' ');
  return `<figure class="${esc(cls)}" style="--ratio:${esc(ratio)}">
  <img src="${esc(image)}" alt="${esc(alt)}" loading="lazy" decoding="async">
  ${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}
</figure>`;
}

/* --------------------------------------------------------------- registry */

const COMPONENTS = {
  kicker: { group: 'atom', summary: 'Rule + tracked label section opener', render: kicker },
  button: { group: 'atom', summary: 'Four-weight action with focus ring and icon', render: button },
  badge: { group: 'atom', summary: 'Compact status chip', render: badge },
  rule: { group: 'atom', summary: 'Hairline divider, optionally labeled', render: rule },
  price: { group: 'atom', summary: 'Tabular-figure price', render: price },
  sectionHeader: { group: 'structure', summary: 'Stacked, split, or centered section opener', render: sectionHeader },
  bentoGrid: { group: 'structure', summary: 'Asymmetric 6-column tile bed', render: bentoGrid },
  splitFeature: { group: 'structure', summary: 'Media/copy split with optional sticky media', render: splitFeature },
  marquee: { group: 'structure', summary: 'Seamless ticker, reduced-motion safe', render: marquee },
  rail: { group: 'structure', summary: 'Snap scroller with edge fades', render: rail },
  statBlock: { group: 'content', summary: 'Oversized numeral with caption', render: statBlock },
  pullQuote: { group: 'content', summary: 'Pull quote with hanging punctuation', render: pullQuote },
  accordion: { group: 'content', summary: 'Native details/summary disclosure set', render: accordion },
  mediaCard: { group: 'content', summary: 'Ratio-locked card with optional scrim overlay', render: mediaCard },
  listRow: { group: 'content', summary: 'Menu row with leader dots', render: listRow },
  infoGrid: { group: 'content', summary: 'Key/value fact grid', render: infoGrid },
  stepList: { group: 'content', summary: 'Numbered process steps', render: stepList },
  ctaBanner: { group: 'content', summary: 'Closing call-to-action banner', render: ctaBanner },
  figureFrame: { group: 'content', summary: 'Ratio-locked figure with caption', render: figureFrame },
};

function render(id, props) {
  const entry = COMPONENTS[id];
  if (!entry) throw new Error(`Unknown component: ${id}`);
  return entry.render(props || {});
}

function catalog() {
  return Object.entries(COMPONENTS).map(([id, meta]) => ({
    id,
    group: meta.group,
    summary: meta.summary,
  }));
}

module.exports = {
  COMPONENTS,
  render,
  catalog,
  icon,
  esc,
  kicker,
  button,
  badge,
  rule,
  price,
  sectionHeader,
  bentoGrid,
  splitFeature,
  marquee,
  rail,
  statBlock,
  pullQuote,
  accordion,
  mediaCard,
  listRow,
  infoGrid,
  stepList,
  ctaBanner,
  figureFrame,
};
