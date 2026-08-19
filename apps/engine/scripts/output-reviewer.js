#!/usr/bin/env node
/**
 * Pre-ship output reviewer.
 *
 * Runs after generate writes dist/, before the quality gate ships.
 * 1. Deterministic structural fixes (empty frames, legacy accents, bad alts,
 *    declarations-outside-rules leftovers already caught upstream).
 * 2. Gemini full-source review that returns safe, applyable ops.
 *
 * Usage: node scripts/output-reviewer.js [--json]
 * Or:    const { reviewAndFix } = require('./output-reviewer');
 */

const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { requestJson, buildReviewPayload } = require('./gemini-client');

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const PAGES = ['index.html', 'menu.html', 'about.html', 'contact.html'];

function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function writeSafe(filePath, contents) {
  fs.writeFileSync(filePath, contents);
}

/**
 * Deterministic fixes that do not need a model.
 * Returns { files: Map<path,html>, fixes: string[] }
 */
function applyDeterministicFixes(files) {
  const fixes = [];
  const out = new Map();

  for (const [name, html0] of files) {
    let html = html0;
    const before = html;

    // Legacy shared accent bars that made every niche look the same.
    if (/hero-taqueria-accent|hero-editorial-accent/.test(html)) {
      html = html.replace(
        /<div class="hero-(?:taqueria|editorial)-accent"[^>]*><\/div>\s*/g,
        '',
      );
      fixes.push(`${name}: removed legacy hero accent bar`);
    }

    // Empty visual frames with no img (or only whitespace).
    html = html.replace(
      /<(div|figure)([^>]*class="[^"]*(?:hero-taqueria-visual|hero-split-visual|about-visual)[^"]*"[^>]*)>\s*<\/\1>/gi,
      () => {
        fixes.push(`${name}: removed empty visual frame`);
        return '';
      },
    );

    // Hardcoded cuisine phrasing in alt text.
    html = html.replace(
      /alt="([^"]*fresh (?:mexican|italian|chinese|thai|indian) food[^"]*)"/gi,
      (m, alt) => {
        const cleaned =
          alt.replace(/\s*[—-]\s*fresh \w+ food/i, '').trim() || 'Restaurant';
        fixes.push(`${name}: stripped hardcoded cuisine alt`);
        return `alt="${cleaned}"`;
      },
    );

    // Duplicate specialty + featured dish names on the same page: drop the
    // specialties block when every card title already appears in featured cards.
    if (
      name === 'index.html' &&
      /taqueria-specialties/.test(html) &&
      /menu-card|featured-scroll-card/.test(html)
    ) {
      const featuredCategories = [
        ...new Set(
          [...html.matchAll(/data-item-category="([^"]+)"/gi)]
            .map((m) => m[1].trim().toLowerCase())
            .filter(Boolean),
        ),
      ];
      const specialtyTitles = [
        ...html.matchAll(
          /class="taqueria-specialty-card"[\s\S]{0,160}?<h3[^>]*>([^<]+)/gi,
        ),
      ].map((m) => m[1].trim().toLowerCase());
      if (
        specialtyTitles.length &&
        featuredCategories.length &&
        specialtyTitles.every((t) => featuredCategories.includes(t))
      ) {
        html = html.replace(
          /<section[^>]*class="[^"]*taqueria-specialties[\s\S]*?<\/section>/i,
          '',
        );
        fixes.push(
          `${name}: removed specialties that duplicated featured categories`,
        );
      }
    }

    if (html !== before) out.set(name, html);
    else out.set(name, html0);
  }

  return { files: out, fixes };
}

async function geminiRequest(prompt) {
  const result = await requestJson(prompt, { timeoutMs: 55000 });
  return result.ok
    ? result.data
    : { error: result.reason, detail: result.detail };
}

function buildGeminiPrompt(payload) {
  return `You are a senior front-end engineer reviewing the FULL generated source of a
restaurant website BEFORE it ships. You must return JSON only:

{
  "pass": boolean,
  "critical_issues": string[],
  "warnings": string[],
  "ops": [
    {"op":"replace","file":"index.html","find":"exact substring","replace":"replacement"},
    {"op":"remove_regex","file":"index.html","pattern":"regex without flags","flags":"gi"}
  ]
}

Rules for ops:
- Only emit ops that fix a CRITICAL issue you listed.
- "find" must be an exact unique substring from the provided source.
- Prefer remove_regex for decorative leftover elements and empty frames.
- Never invent new marketing copy, never change prices, never invent dishes.
- Never rewrite signed CDN image URLs (paths containing /resize: or /rs:).
- If the homepage shows BOTH specialty cards and featured dishes for the same
  category/dishes, remove the specialties section.
- If a thin orange-bordered image frame has a broken/missing image, remove the frame.
- If a decorative accent/trim appears on every page identically and looks like a
  template leftover, remove it from non-hero pages.

Pages may be truncated and whitespace is collapsed, so a "find" string must be
short and distinctive. Never emit an op for a truncated region.

SITE SOURCE:
${JSON.stringify(payload)}`;
}

// A single op may not remove more than this share of a page. A greedy model
// regex like /<section[\s\S]*<\/section>/ can otherwise swallow the document
// and get logged as a successful "fix".
const MAX_OP_SHRINK = 0.25;

function applyOps(files, ops) {
  const fixes = [];
  const rejected = [];
  if (!Array.isArray(ops)) return { files, fixes, rejected };

  for (const op of ops) {
    if (!op || !op.file || !files.has(op.file)) continue;
    const before = files.get(op.file);
    let html = before;

    if (
      op.op === 'replace' &&
      typeof op.find === 'string' &&
      typeof op.replace === 'string'
    ) {
      if (!op.find || op.find.length < 8) continue;
      if (!html.includes(op.find)) continue;
      // Refuse ops that rewrite signed image processing paths.
      if (
        /\/(?:resize|rs):/i.test(op.find) ||
        /\/(?:resize|rs):/i.test(op.replace)
      )
        continue;
      // The prompt asks for a unique substring; if it is not unique, the model
      // did not mean "every occurrence", so replace only the first.
      const at = html.indexOf(op.find);
      html = html.slice(0, at) + op.replace + html.slice(at + op.find.length);
      if (html !== before)
        fixes.push(`${op.file}: replace (${op.find.slice(0, 40)}…)`);
    } else if (op.op === 'remove_regex' && typeof op.pattern === 'string') {
      if (
        /(\+|\*|\?)\1|\(\?[^)]*[+*]/.test(op.pattern) ||
        op.pattern.length > 200
      )
        continue;
      try {
        const re = new RegExp(op.pattern, op.flags || 'gi');
        html = html.replace(re, '');
        if (html !== before)
          fixes.push(`${op.file}: remove_regex /${op.pattern.slice(0, 40)}/`);
      } catch {
        /* ignore bad regex from model */
      }
    }

    const shrink = before.length
      ? (before.length - html.length) / before.length
      : 0;
    if (shrink > MAX_OP_SHRINK) {
      rejected.push(
        `${op.file}: rejected ${op.op} — would remove ${Math.round(shrink * 100)}% of the page`,
      );
      if (fixes.length) fixes.pop();
      continue;
    }

    files.set(op.file, html);
  }

  return { files, fixes, rejected };
}

async function reviewAndFix(distDir = DIST) {
  const files = new Map();
  for (const page of PAGES) {
    files.set(page, readSafe(path.join(distDir, page)));
  }
  const css = readSafe(path.join(distDir, 'styles.css'));

  const det = applyDeterministicFixes(files);
  let working = det.files;
  const allFixes = [...det.fixes];

  const gemini = await geminiRequest(
    buildGeminiPrompt(
      buildReviewPayload({ pages: Object.fromEntries(working), css }),
    ),
  );

  const rejectedOps = [];
  if (gemini?.ops?.length) {
    const applied = applyOps(working, gemini.ops);
    working = applied.files;
    allFixes.push(...applied.fixes);
    rejectedOps.push(...applied.rejected);
  }
  rejectedOps.forEach((r) => console.warn(`[output-reviewer] ${r}`));

  for (const [name, html] of working) {
    const original = readSafe(path.join(distDir, name));
    if (html && html !== original) writeSafe(path.join(distDir, name), html);
  }

  // A review that errored has no verdict. Reporting `pass: true` here is what
  // let a rate-limited (http_429) run look like a clean bill of health, so
  // `pass` stays null and callers must read `ran`.
  const geminiResult =
    !gemini || gemini.error
      ? {
          ran: false,
          pass: null,
          error: gemini?.error || 'unavailable',
          critical_issues: [],
          warnings: [],
          ops_applied: 0,
        }
      : {
          ran: true,
          pass: gemini.pass !== false,
          critical_issues: gemini.critical_issues || [],
          warnings: gemini.warnings || [],
          ops_applied: allFixes.length,
        };

  return {
    fixes: allFixes,
    rejected_ops: rejectedOps,
    gemini: geminiResult,
    reviewed: geminiResult.ran,
  };
}

module.exports = { reviewAndFix, applyDeterministicFixes };

if (require.main === module) {
  reviewAndFix()
    .then((result) => {
      const jsonOnly = process.argv.includes('--json');
      if (!jsonOnly) {
        console.log('[output-reviewer] Applied fixes:');
        if (!result.fixes.length) console.log('  (none)');
        else result.fixes.forEach((f) => console.log(`  • ${f}`));
        if (!result.gemini?.ran) {
          console.log(
            `[output-reviewer] Gemini NOT RUN (${result.gemini?.error || 'unavailable'}) — deterministic fixes only`,
          );
        } else {
          console.log(
            `[output-reviewer] Gemini: ${result.gemini.pass ? 'pass' : 'fail'} (${(result.gemini.critical_issues || []).length} critical)`,
          );
        }
      }
      console.log(JSON.stringify(result));
      // Any reported failure is worth a non-zero exit, even with an empty
      // issue list — a model that says "fail" and names nothing is still not
      // an approval.
      const failed = result.gemini?.ran && result.gemini.pass === false;
      process.exit(failed ? 1 : 0);
    })
    .catch((err) => {
      console.error('[output-reviewer] Error:', err.message);
      process.exit(1);
    });
}
