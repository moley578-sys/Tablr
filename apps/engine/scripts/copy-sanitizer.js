#!/usr/bin/env node
/**
 * Canonical guard for "is this string safe to render as human copy?".
 *
 * Why this module exists
 * ----------------------
 * Code kept leaking into shipped pages (an @font-face rule as a hero lede, a
 * Weebly analytics assignment as an about paragraph) because detection was a
 * denylist: a list of code shapes someone had seen before. Anything unforeseen
 * passed. `_W.Analytics = _W.Analytics || {'trackers': {}};` slipped through
 * every rule because they all required a var/let/const/function keyword and
 * that line is a bare member assignment.
 *
 * A denylist cannot be finished — site builders emit endlessly varied inline
 * script and style. So the primary test here is inverted: copy must positively
 * look like prose (mostly letters and words, no braces, low symbol density).
 * Unknown code shapes fail that test without anyone having to predict them.
 * The denylist is kept as a fast, specific second opinion.
 *
 * The rules are mirrored in extract_brand.py. Both sides are held to the shared
 * corpus in fixtures/copy-corpus.json so they cannot drift apart silently.
 */

// Specific, high-confidence code signatures. Order is irrelevant; any match
// disqualifies the string.
const CODE_SIGNATURES = [
  // CSS at-rules and selector blocks.
  /@(?:font-face|media|import|keyframes|charset|supports)\b/i,
  /^\s*[.#][A-Za-z][\w-]*\s*(?:[,>+~][^{]*)?\{/,
  /!important\b/i,
  /\burl\(\s*["']?(?:https?:)?\/\//i,
  /\bformat\(\s*["'](?:woff2?|truetype|opentype|embedded-opentype|svg)["']\s*\)/i,
  // Declarations and statements.
  /\b(?:var|let|const|function)\s+[A-Za-z_$][\w$]*\s*[=(]/,
  /\bfunction\s*\(|=>\s*\{|\}\s*\)\s*;|;\s*\}\s*$/,
  // Bare member assignment: the shape that shipped to production.
  /[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)+\s*=(?!=)/,
  // Operators that do not occur in venue copy.
  /\|\||&&|===|!==|=>|\+=|\+\+|\bnull\b\s*[;,)]|\bundefined\b\s*[;,)]/,
  // Object/array literals with quoted keys.
  /[{[]\s*["'][\w-]+["']\s*:/,
  // Browser and analytics globals.
  /\b(?:document|window|navigator|localStorage|sessionStorage|dataLayer|gtag|ga|fbq)\s*\.\s*[A-Za-z_$]/,
  /\b(?:getElementById|querySelector(?:All)?|addEventListener|createElement|appendChild)\s*\(/,
  // Raw markup that survived a text extraction.
  /<\/?(?:script|style|iframe|link|meta|div|span)\b/i,
];

// A run of CSS declarations: "font-style: normal; font-weight: 500; src: ...".
const CSS_DECLARATION = /[a-z-]+\s*:\s*[^;{}]+;/gi;
const CSS_DECLARATION_RUN_MIN = 3;

// Characters that effectively never appear in restaurant marketing copy.
// Note `$` is deliberately absent: prices are legitimate copy.
const NON_PROSE_CHARS = /[{}[\]\\`<>=]/;

// A letter or underscore immediately followed by "(" is a call, not prose.
// Real copy puts a space before an opening parenthesis: "we cater (with notice)".
const CALL_SHAPE = /[A-Za-z_$][\w$]*\(/;

/**
 * Positive test: does this read like human-written prose?
 *
 * Deliberately structural rather than semantic, so it generalises to code
 * shapes nobody has catalogued. Thresholds are loose enough for real copy
 * including prices, ampersands, accents and em dashes.
 */
function looksLikeProse(text) {
  const t = String(text || '').trim();
  if (!t) return false;

  // Braces, brackets, backslashes, backticks, angle brackets and assignment
  // operators signal markup or code rather than a sentence.
  if (NON_PROSE_CHARS.test(t)) return false;

  // One semicolon can be stylistic punctuation; several means statements.
  if ((t.match(/;/g) || []).length >= 2) return false;

  // A statement terminator. Sentences end in '.', '!' or '?'.
  if (/;\s*$/.test(t)) return false;

  // Function-call syntax.
  if (CALL_SHAPE.test(t)) return false;

  // Letters should dominate. Code is dense with operators and punctuation.
  const letters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
  if (letters / t.length < 0.55) return false;

  // Identifier-shaped tokens (snake_case, camelCase, $refs) should be rare.
  const words = t.split(/\s+/).filter((w) => /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(w));
  if (words.length >= 2) {
    const identifierish = words.filter((w) => /[_$]|[a-z][A-Z]/.test(w)).length;
    if (identifierish / words.length > 0.3) return false;
  }

  return true;
}

/** Denylist opinion: does this contain a known code signature? */
function isSourceCodeCopy(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (CODE_SIGNATURES.some((re) => re.test(t))) return true;
  const declarations = t.match(CSS_DECLARATION);
  return Boolean(declarations && declarations.length >= CSS_DECLARATION_RUN_MIN);
}

/**
 * The single question callers should ask before rendering a string as copy.
 * Fails closed: anything that is not recognisably prose is refused.
 */
function isRenderableCopy(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (isSourceCodeCopy(t)) return false;
  return looksLikeProse(t);
}

module.exports = {
  isRenderableCopy,
  isSourceCodeCopy,
  looksLikeProse,
  CODE_SIGNATURES,
};
