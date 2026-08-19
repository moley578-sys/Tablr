'use strict';

/**
 * Tax handling for generated ordering UI.
 *
 * A restaurant site must never state a total it cannot stand behind. Menu
 * prices are pre-tax almost everywhere, so calling the cart sum "Total" quietly
 * understates what the guest pays. We only ever apply a rate the source states;
 * otherwise the cart shows a subtotal and says tax lands at checkout.
 */

// "All prices include sales tax", "tax included".
const INCLUSIVE = new RegExp(
  [
    String.raw`\btax[-\s]?inclusive\b`,
    String.raw`\btax(?:es)?\s+included\b`,
    String.raw`\bprices?\s+include\s+(?:all\s+)?(?:applicable\s+)?(?:sales\s+)?tax(?:es)?\b`,
    String.raw`\bincludes?\s+(?:all\s+)?(?:applicable\s+)?sales\s+tax\b`,
  ].join('|'),
  'i',
);

// "6% sales tax", "sales tax of 6%", "sales tax: 6.25%".
const RATE_PATTERNS = [
  /\b(\d{1,2}(?:\.\d{1,3})?)\s*%\s*(?:state\s+|local\s+|city\s+|county\s+|meals?\s+|restaurant\s+|prepared\s+food\s+)*(?:sales\s+)?tax\b/i,
  /\b(?:sales|meals?|restaurant|prepared\s+food)\s+tax(?:\s+rate)?\s*(?:of|is|:|=)?\s*(\d{1,2}(?:\.\d{1,3})?)\s*%/i,
];

// "plus tax", "tax not included", "tax calculated at checkout".
const EXCLUSIVE = new RegExp(
  [
    String.raw`\bplus\s+(?:applicable\s+)?(?:sales\s+)?tax(?:es)?\b`,
    String.raw`\b(?:excluding|before|not\s+including)\s+(?:applicable\s+)?(?:sales\s+)?tax(?:es)?\b`,
    String.raw`\btax(?:es)?\s+(?:not\s+included|extra|additional)\b`,
    String.raw`\btax(?:es)?\s*(?:and\s+fees\s*)?(?:are\s+)?(?:calculated|applied|added|assessed)\s+at\s+(?:checkout|the\s+register|pickup)\b`,
  ].join('|'),
  'i',
);

// A prepared-food rate above this is a scrape artefact, not a tax.
const MAX_PLAUSIBLE_RATE = 0.15;

const UNKNOWN_NOTE = 'Sales tax is calculated at checkout.';

function evidenceBlob(brand = {}) {
  const entities = brand.brand_entities || {};
  const story = entities.about_story || {};
  return [
    entities.usp,
    story.lead,
    ...(story.paragraphs || []),
    ...(story.highlights || []),
    ...(entities.services || []),
    (entities.venue_facts || {}).tax_note,
    (entities.venue_facts || {}).hours,
  ]
    .filter((part) => typeof part === 'string' && part)
    .join('\n');
}

function readRate(text) {
  for (const pattern of RATE_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    const percent = Number(match[1]);
    if (!Number.isFinite(percent) || percent <= 0) continue;
    const rate = percent / 100;
    if (rate > MAX_PLAUSIBLE_RATE) continue;
    return { rate, quote: match[0].trim() };
  }
  return null;
}

/**
 * @returns {{mode: 'unknown'|'inclusive'|'exclusive', rate: number|null,
 *            note: string, source: string, evidence: string}}
 */
function resolveTaxPolicy(brand = {}) {
  const declared = brand.tax || (brand.brand_entities || {}).tax || null;
  if (declared && typeof declared === 'object') {
    const mode = ['inclusive', 'exclusive'].includes(declared.mode) ? declared.mode : 'unknown';
    const rate = Number(declared.rate);
    const usableRate = Number.isFinite(rate) && rate > 0 && rate <= MAX_PLAUSIBLE_RATE ? rate : null;
    if (mode === 'inclusive') {
      return {
        mode: 'inclusive',
        rate: null,
        note: declared.note || 'Prices include sales tax.',
        source: 'extraction',
        evidence: declared.evidence || '',
      };
    }
    if (mode === 'exclusive' && usableRate) {
      return {
        mode: 'exclusive',
        rate: usableRate,
        note: declared.note || `Sales tax (${(usableRate * 100).toFixed(usableRate * 100 % 1 ? 2 : 0)}%) is added at checkout.`,
        source: 'extraction',
        evidence: declared.evidence || '',
      };
    }
  }

  const blob = evidenceBlob(brand);
  if (blob && INCLUSIVE.test(blob)) {
    return {
      mode: 'inclusive',
      rate: null,
      note: 'Prices include sales tax.',
      source: 'venue_copy',
      evidence: (blob.match(INCLUSIVE) || [''])[0].trim(),
    };
  }
  const found = blob ? readRate(blob) : null;
  if (found) {
    const percent = found.rate * 100;
    return {
      mode: 'exclusive',
      rate: found.rate,
      note: `Sales tax (${percent % 1 ? percent.toFixed(2) : percent}%) is added at checkout.`,
      source: 'venue_copy',
      evidence: found.quote,
    };
  }
  if (blob && EXCLUSIVE.test(blob)) {
    return {
      mode: 'unknown',
      rate: null,
      note: UNKNOWN_NOTE,
      source: 'venue_copy',
      evidence: (blob.match(EXCLUSIVE) || [''])[0].trim(),
    };
  }
  // No statement either way: a subtotal is the only honest number to show.
  return { mode: 'unknown', rate: null, note: UNKNOWN_NOTE, source: 'default', evidence: '' };
}

module.exports = { resolveTaxPolicy, MAX_PLAUSIBLE_RATE, UNKNOWN_NOTE };
