'use strict';

/**
 * UX polish probe — walks the modernized dist/ for unmatching words, leftover
 * platform chrome, and copy that hurts guest experience, then applies safe
 * polish ops.
 *
 * Providers
 * ---------
 * stub     deterministic polish only (default)
 * gemini   deterministic + probe-lane Gemini enhancements
 *
 * Uses PROBE_GEMINI_API_KEY (shared with the tax probe), never GEMINI_API_KEY.
 *
 *   UX_PROBE_PROVIDER=gemini node scripts/run-ux-probe.js
 */

const fs = require('fs');
const path = require('path');
const { requestJson, buildReviewPayload } = require('./gemini-client');
const { probeGeminiApiKey, probeGeminiModel } = require('./probe-keys');

const PAGES = ['index.html', 'menu.html', 'about.html', 'contact.html'];
const MAX_OP_SHRINK = 0.2;

const PROVIDERS = Object.create(null);

function registerUxProbeProvider(name, fn) {
  PROVIDERS[
    String(name || '')
      .trim()
      .toLowerCase()
  ] = fn;
}

function listUxProbeProviders() {
  return Object.keys(PROVIDERS);
}

function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function loadPages(distDir) {
  const files = new Map();
  for (const page of PAGES) {
    files.set(page, readSafe(path.join(distDir, page)));
  }
  return files;
}

function loadBrand(root) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(root, 'brand_colors.json'), 'utf8'),
    );
  } catch {
    return {};
  }
}

// Platform / CDN / bot-wall phrases that must never appear as venue copy.
const BOILERPLATE = [
  /performing security verification/gi,
  /checking your browser before accessing/gi,
  /just a moment\.{0,3}\s*please wait/gi,
  /enable javascript and cookies to continue/gi,
  /cloudflare|attention required|ray id:/gi,
  /server error in ['"]?\/|ordercounter|internal server error/gi,
  /this site is protected by recaptcha/gi,
  /please complete the security check/gi,
];

// Generic AI filler that reads as unmatching on a real restaurant site.
const FILLER = [
  /a table worth travelling for/gi,
  /where every bite tells a story/gi,
  /culinary journey awaits/gi,
  /experience the essence of/gi,
  /taste the difference(?:\s+today)?/gi,
];

function visibleText(html) {
  return String(html || '')
    .replace(
      /<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      ' ',
    )
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic polish — always runs, key or not.
 * Finds unmatching words (wrong brand, bot walls, cuisine mismatch) and
 * strips or softens them without inventing a new marketing voice.
 */
function applyDeterministicUxPolish(files, brand = {}) {
  const fixes = [];
  const findings = [];
  const business = String(
    brand.brand_entities?.name || brand.business_name || '',
  ).trim();
  const out = new Map();

  for (const [name, html0] of files) {
    let html = html0;
    const before = html;

    for (const re of BOILERPLATE) {
      if (re.test(html)) {
        findings.push(`${name}: platform/security boilerplate`);
        html = html.replace(re, '');
        // Empty leftover paragraphs after the strip.
        html = html.replace(/<(p|span|div|li)([^>]*)>\s*<\/\1>/gi, '');
        fixes.push(`${name}: removed security/platform boilerplate`);
        re.lastIndex = 0;
      }
    }

    for (const re of FILLER) {
      if (re.test(html)) {
        findings.push(`${name}: generic filler phrase`);
        html = html.replace(re, '');
        html = html.replace(/<(p|span)([^>]*)>\s*<\/\1>/gi, '');
        fixes.push(`${name}: removed generic filler phrase`);
        re.lastIndex = 0;
      }
    }

    // Wrong venue name left in from a previous job or mirror scrape.
    if (business && business.length >= 4) {
      const wrongVenue = html.match(
        /\b(?:Welcome to|About)\s+([A-Z][A-Za-z0-9'&.\-\s]{2,40})\b/g,
      );
      if (wrongVenue) {
        for (const hit of wrongVenue) {
          const named = hit.replace(/^(?:Welcome to|About)\s+/i, '').trim();
          if (
            named &&
            named.toLowerCase() !== business.toLowerCase() &&
            !business.toLowerCase().includes(named.toLowerCase()) &&
            !named
              .toLowerCase()
              .includes(business.toLowerCase().split(/\s+/)[0])
          ) {
            findings.push(`${name}: unmatching venue wording "${named}"`);
          }
        }
      }
    }

    // Empty ledes left after scrubbing.
    html = html.replace(
      /<(p)([^>]*class="[^"]*lede[^"]*"[^>]*)>\s*<\/\1>/gi,
      '',
    );

    out.set(name, html !== before ? html : html0);
  }

  return { files: out, fixes, findings };
}

function aboutGuestCopy(html) {
  const copy = String(html || '').match(
    /class="about-copy"[\s\S]*?<\/section>/i,
  );
  const chunk = copy ? copy[0] : String(html || '');
  return visibleText(chunk);
}

function wouldEmptyAboutCopy(op, before, after) {
  if (!op || op.file !== 'about.html') return false;
  const deleting =
    (op.op === 'replace' && !(op.replace || '').trim()) ||
    op.op === 'remove_regex';
  if (!deleting) return false;
  const beforeCopy = aboutGuestCopy(before);
  const afterCopy = aboutGuestCopy(after);
  return beforeCopy.length >= 40 && afterCopy.length < 24;
}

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
      if (
        /\/(?:resize|rs):/i.test(op.find) ||
        /\/(?:resize|rs):/i.test(op.replace)
      )
        continue;
      // Never invent prices or dish names via replace.
      if (/\$\s*\d/.test(op.replace) && !/\$\s*\d/.test(op.find)) continue;
      const at = html.indexOf(op.find);
      html = html.slice(0, at) + op.replace + html.slice(at + op.find.length);
      if (html !== before)
        fixes.push(`${op.file}: ux replace (${op.find.slice(0, 36)}…)`);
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
          fixes.push(
            `${op.file}: ux remove_regex /${op.pattern.slice(0, 36)}/`,
          );
      } catch {
        /* ignore */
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
    if (wouldEmptyAboutCopy(op, before, html)) {
      rejected.push(
        `${op.file}: rejected ${op.op} — would delete the About section's only guest copy`,
      );
      if (fixes.length) fixes.pop();
      continue;
    }
    files.set(op.file, html);
  }

  return { files, fixes, rejected };
}

function buildUxPrompt(payload) {
  return `You are a guest-experience editor reviewing a newly modernized restaurant website.
Return JSON only:

{
  "pass": boolean,
  "findings": string[],
  "ops": [
    {"op":"replace","file":"index.html","find":"exact substring","replace":"replacement"},
    {"op":"remove_regex","file":"index.html","pattern":"regex without flags","flags":"gi"}
  ]
}

Look for:
- Unmatching words (wrong venue name, leftover platform/bot text, cuisine that does not match the menu)
- Awkward or truncated hero/about sentences that read unfinished
- Repeated specialty rails that dilute the featured dishes
- Empty frames, security-verification messages, CDN error strings in guest-facing copy

Rules for ops:
- Only fix guest-facing copy or remove leftover chrome — never invent dishes, prices, hours, phone numbers, or addresses.
- Prefer tightening awkward sentences over rewriting brand voice.
- Never delete the About page's only description, even if it overlaps the meta description. Leave it, or replace it with better public-history copy — do not replace it with an empty string.
- "find" must be an exact unique substring from the provided source.
- Keep ops small; never rewrite an entire section.
- If nothing is wrong, return pass:true and ops:[].

SITE SOURCE:
${JSON.stringify(payload)}`;
}

async function runGeminiUx(files, brand, env) {
  const key = probeGeminiApiKey(env);
  if (!key) {
    return {
      status: 'not_configured',
      findings: [],
      ops: [],
      hint: 'Set PROBE_GEMINI_API_KEY to enable the UX Gemini lane.',
    };
  }

  const pages = {};
  for (const [name, html] of files) pages[name] = html;
  const payload = buildReviewPayload({
    pages,
    business: brand.brand_entities?.name || '',
    niche: brand.niche_label || brand.niche || '',
    focus: 'guest_experience_and_unmatching_words',
  });

  const result = await requestJson(buildUxPrompt(payload), {
    timeoutMs: 55000,
    apiKey: key,
    models: [probeGeminiModel(env), 'gemini-2.5-flash', 'gemini-2.0-flash'],
  });

  if (!result.ok) {
    return {
      status: 'error',
      findings: [],
      ops: [],
      error: result.reason,
      detail: result.detail || '',
    };
  }

  const data = result.data || {};
  return {
    status: 'ok',
    model: result.model,
    findings: Array.isArray(data.findings) ? data.findings : [],
    ops: Array.isArray(data.ops) ? data.ops : [],
    pass: Boolean(data.pass),
  };
}

async function probeUxExperience(opts = {}) {
  const env = opts.env || process.env;
  const root = opts.root || process.cwd();
  const distDir = opts.distDir || path.join(root, 'dist');
  const providerName = String(opts.provider || env.UX_PROBE_PROVIDER || 'stub')
    .trim()
    .toLowerCase();
  const provider = PROVIDERS[providerName];
  if (!provider) {
    return {
      provider: providerName,
      status: 'missing',
      fixes: [],
      findings: [`UX probe provider "${providerName}" is not registered.`],
      rejected: [],
    };
  }
  return provider({ ...opts, env, root, distDir });
}

registerUxProbeProvider('stub', async ({ distDir, root, write = true }) => {
  const brand = loadBrand(root);
  const original = loadPages(distDir);
  const det = applyDeterministicUxPolish(original, brand);
  if (write) {
    for (const [name, html] of det.files) {
      if (html !== original.get(name)) {
        fs.writeFileSync(path.join(distDir, name), html);
      }
    }
    fs.writeFileSync(
      path.join(distDir, 'ux-probe.json'),
      JSON.stringify(
        {
          provider: 'stub',
          status: 'ok',
          fixes: det.fixes,
          findings: det.findings,
          rejected: [],
          gemini: { status: 'skipped' },
          verified_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  }
  return {
    provider: 'stub',
    status: 'ok',
    fixes: det.fixes,
    findings: det.findings,
    rejected: [],
    gemini: { status: 'skipped' },
  };
});

registerUxProbeProvider(
  'gemini',
  async ({ distDir, root, write = true, env }) => {
    const brand = loadBrand(root);
    const files = loadPages(distDir);
    const det = applyDeterministicUxPolish(files, brand);
    let working = det.files;
    const allFixes = [...det.fixes];
    const allFindings = [...det.findings];

    const gemini = await runGeminiUx(working, brand, env || process.env);
    let rejected = [];
    if (gemini.status === 'ok' && gemini.ops.length) {
      const applied = applyOps(working, gemini.ops);
      working = applied.files;
      allFixes.push(...applied.fixes);
      rejected = applied.rejected;
    }
    if (Array.isArray(gemini.findings)) allFindings.push(...gemini.findings);

    if (write) {
      for (const [name, html] of working) {
        if (html !== files.get(name)) {
          fs.writeFileSync(path.join(distDir, name), html);
        }
      }
      fs.writeFileSync(
        path.join(distDir, 'ux-probe.json'),
        JSON.stringify(
          {
            provider: 'gemini',
            status: gemini.status,
            fixes: allFixes,
            findings: allFindings,
            rejected,
            gemini,
            verified_at: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    }

    return {
      provider: 'gemini',
      status:
        gemini.status === 'ok' || gemini.status === 'not_configured'
          ? 'ok'
          : gemini.status,
      fixes: allFixes,
      findings: allFindings,
      rejected,
      gemini,
    };
  },
);

module.exports = {
  probeUxExperience,
  registerUxProbeProvider,
  listUxProbeProviders,
  applyDeterministicUxPolish,
  applyOps,
  visibleText,
};
