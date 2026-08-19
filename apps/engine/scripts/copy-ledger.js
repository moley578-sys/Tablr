#!/usr/bin/env node
/**
 * Tracks every sentence the generator renders so no two slots say the same
 * thing.
 *
 * Generated sites were echoing one string everywhere: the venue positioning
 * line appeared as the hero lede *and* the footer blurb on every page, and the
 * home page's about teaser repeated verbatim as the about page's hero. It reads
 * as though the site ran out of things to say.
 *
 * Two scopes, because repetition is not always wrong:
 *   - 'page'  — must be unique within a page. Site-wide chrome (a footer
 *               blurb) may legitimately repeat from page to page, but must not
 *               duplicate other copy on the page it sits in.
 *   - 'site'  — must be unique across the whole build. For editorial content
 *               where a reader moving between pages would notice the repeat.
 */

/**
 * Normalise for comparison: case, punctuation and whitespace differences do
 * not make two sentences meaningfully different.
 */
function fingerprint(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Very short strings (labels, single words) collide constantly and are not
// what this guards against.
const MIN_TRACKED_WORDS = 6;

function isTrackable(text) {
  return fingerprint(text).split(' ').filter(Boolean).length >= MIN_TRACKED_WORDS;
}

class CopyLedger {
  constructor() {
    this.byPage = new Map(); // pageId -> Set<fingerprint>
    this.site = new Map(); // fingerprint -> { page, slot }
    this.rejections = [];
  }

  _pageSet(pageId) {
    const key = pageId || 'unknown';
    if (!this.byPage.has(key)) this.byPage.set(key, new Set());
    return this.byPage.get(key);
  }

  /** Has this wording already been used somewhere that matters for `scope`? */
  isTaken(text, { page, scope = 'page' } = {}) {
    if (!isTrackable(text)) return false;
    const fp = fingerprint(text);
    if (scope === 'site') return this.site.has(fp);
    return this._pageSet(page).has(fp);
  }

  /** Record wording as used. Returns the text unchanged for easy chaining. */
  record(text, { page, slot = '' } = {}) {
    if (!isTrackable(text)) return text;
    const fp = fingerprint(text);
    this._pageSet(page).add(fp);
    if (!this.site.has(fp)) this.site.set(fp, { page: page || 'unknown', slot });
    return text;
  }

  /**
   * Reserve wording for a slot before rendering begins.
   *
   * Pages render in nav order, so without this the home page's teaser claimed
   * the story lead and the about page — the copy's natural home — was left
   * repeating it or scrambling for a fallback. Reserving lets the owning slot
   * win regardless of render order; other slots must find their own line.
   */
  reserve(text, { slot }) {
    if (!isTrackable(text) || !slot) return;
    const fp = fingerprint(text);
    if (!this.site.has(fp)) this.site.set(fp, { page: 'reserved', slot, reserved: true });
  }

  /** Is this wording reserved for a slot other than `slot`? */
  _reservedElsewhere(fp, slot) {
    const entry = this.site.get(fp);
    return Boolean(entry && entry.reserved && entry.slot !== slot);
  }

  /**
   * Claim wording for a slot, falling back to alternatives when it is already
   * spoken for. Returns '' when every candidate is taken so the caller can
   * omit the element rather than repeat itself.
   */
  claim(text, { page, slot = '', scope = 'page', fallbacks = [] } = {}) {
    const candidates = [text, ...fallbacks];
    for (const candidate of candidates) {
      const value = String(candidate || '').trim();
      if (!value) continue;
      const fp = fingerprint(value);
      // A slot may always take back wording reserved for itself, even though
      // the reservation makes it look taken to everyone else.
      const ownReservation = this.site.get(fp)?.reserved && this.site.get(fp).slot === slot;
      if (!ownReservation) {
        if (this._reservedElsewhere(fp, slot)) continue;
        if (this.isTaken(value, { page, scope })) continue;
      }
      return this.record(value, { page, slot });
    }
    const attempted = String(text || '').trim();
    if (attempted) {
      this.rejections.push({ page: page || 'unknown', slot, text: attempted.slice(0, 120) });
    }
    return '';
  }

  /** Duplicates that survived, for build diagnostics. */
  report() {
    return { rejections: this.rejections };
  }
}

// Block-level elements that carry copy a reader would notice repeating.
const COPY_BLOCK = /<(p|h2|h3|blockquote)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
const MIN_DEDUPE_WORDS = 12;

/**
 * Final guarantee that no page repeats another page's copy.
 *
 * Claiming copy slot by slot inside the generator only covers the slots someone
 * remembered to wire, and there are dozens of builders. This runs once over the
 * assembled HTML, in page priority order, and drops any block of copy already
 * shown on an earlier page. Whatever new section someone adds later is covered
 * automatically.
 *
 * Footers are left alone: repeating site-wide chrome is a design decision, and
 * the footer already avoids echoing its own page.
 *
 * @param {Array<{id:string, html:string}>} pages in priority order
 * @returns {{pages: Array, removals: Array}}
 */
function dedupeAcrossPages(pages) {
  const seen = new Set();
  const removals = [];

  const result = pages.map(({ id, html }) => {
    // Protect the footer from edits by lifting it out, then restoring it.
    const footers = [];
    let body = String(html || '').replace(/<footer\b[\s\S]*?<\/footer>/gi, (m) => {
      footers.push(m);
      return `\u0000FOOTER${footers.length - 1}\u0000`;
    });

    body = body.replace(COPY_BLOCK, (match, tag, attrs, inner) => {
      const text = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const fp = fingerprint(text);
      if (fp.split(' ').filter(Boolean).length < MIN_DEDUPE_WORDS) return match;
      if (!seen.has(fp)) {
        seen.add(fp);
        return match;
      }
      removals.push({ page: id, tag, text: text.slice(0, 90) });
      return '';
    });

    body = body.replace(/\u0000FOOTER(\d+)\u0000/g, (_, i) => footers[Number(i)]);
    return { id, html: body };
  });

  return { pages: result, removals };
}

module.exports = { CopyLedger, fingerprint, isTrackable, dedupeAcrossPages };
