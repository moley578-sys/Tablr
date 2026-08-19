#!/usr/bin/env node
/**
 * Shared Gemini JSON client for the review stages.
 *
 * The quality gate and the output reviewer previously carried their own copies
 * of this request code, and they drifted: the reviewer grew a model fallback
 * chain while the gate kept a single hardcoded name. When GEMINI_MODEL was
 * pinned to a model that Google retired, the gate's review returned http_404
 * on every run and reported nothing, so builds scored 100/100 having never
 * been reviewed. One implementation, one fallback policy.
 *
 * Always resolves to an envelope — never throws, never returns bare null:
 *   { ok: true,  data: <parsed JSON>, model }
 *   { ok: false, reason: 'http_404' | 'timeout' | 'no_api_key' | ..., detail }
 */

const https = require('https');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

// Ordered by preference. A retired or misspelled GEMINI_MODEL falls through to
// a live one instead of disabling review entirely.
function modelCandidates() {
  return [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-flash-latest',
  ].filter(Boolean);
}

function apiKey() {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();
}

function requestOnce(prompt, model, timeoutMs, keyOverride) {
  const key = (keyOverride || apiKey()).trim();
  if (!key) return Promise.resolve({ ok: false, reason: 'no_api_key' });

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      // Reviews of a full site are long; 4096 left the model finishing on
      // MAX_TOKENS with an empty body, which surfaced as unparseable_response.
      maxOutputTokens: 8192,
      // Ask for JSON directly instead of parsing it out of a ```json fence.
      responseMimeType: 'application/json',
      // The 2.5 models spend output budget on thinking before emitting text.
      // On a large payload that consumed the entire budget and returned
      // nothing, so the verdict never arrived. A structured audit against
      // explicit rules does not need the reasoning budget.
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: 'generativelanguage.googleapis.com',
        path: `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            resolve({
              ok: false,
              reason: `http_${res.statusCode}`,
              detail: data.slice(0, 200),
              model,
            });
            return;
          }
          try {
            const parsed = JSON.parse(data);
            const candidate = parsed.candidates?.[0];
            const text =
              candidate?.content?.parts
                ?.map((p) => p.text)
                .filter(Boolean)
                .join('') || '';
            const match = text.match(/\{[\s\S]*\}/);
            if (!match) {
              // Name the cause instead of lumping every empty body together:
              // a truncated answer and a refusal need different responses.
              const finish = candidate?.finishReason || '';
              const reason =
                finish === 'MAX_TOKENS'
                  ? 'truncated_response'
                  : finish && finish !== 'STOP'
                    ? `finish_${finish.toLowerCase()}`
                    : 'unparseable_response';
              resolve({ ok: false, reason, model });
              return;
            }
            resolve({ ok: true, data: JSON.parse(match[0]), model });
          } catch (err) {
            resolve({
              ok: false,
              reason: 'parse_error',
              detail: err.message,
              model,
            });
          }
        });
      },
    );
    req.on('error', (err) =>
      resolve({ ok: false, reason: 'network', detail: err.message, model }),
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve({ ok: false, reason: 'timeout', model });
    });
    req.write(body);
    req.end();
  });
}

/**
 * Ask for a JSON response, retrying other models only when the failure says
 * the model itself is the problem. Rate limits and timeouts are not retried
 * across models — the next model shares the same quota.
 */
async function requestJson(
  prompt,
  { timeoutMs = 55000, apiKey: keyOverride, models } = {},
) {
  const candidates =
    Array.isArray(models) && models.length ? models : modelCandidates();
  let last = { ok: false, reason: 'no_api_key' };
  const tried = [];

  const aggregateDeadline = Date.now() + timeoutMs * 2.5;
  for (const model of candidates) {
    if (tried.includes(model)) continue;
    if (Date.now() > aggregateDeadline) {
      last = { ok: false, reason: 'aggregate_timeout' };
      break;
    }
    tried.push(model);
    const result = await requestOnce(prompt, model, timeoutMs, keyOverride);
    if (result.ok) return result;
    last = result;
    if (result.reason !== 'http_404') break;
  }

  return { ...last, tried };
}

// ── Review payload shaping ─────────────────────────────────────────────
//
// Callers used to stringify every page plus 60k of CSS and then slice the
// serialized JSON to a character cap. That was ~46k tokens per review, which
// free-tier Gemini rejects outright, and slicing serialized JSON can cut
// mid-string and hand the model malformed input it then reasons about. Budget
// each field before serializing instead.
const REVIEW_LIMITS = {
  perPage: Number(process.env.REVIEW_PAGE_CHARS || 9000),
  css: Number(process.env.REVIEW_CSS_CHARS || 4000),
};

/**
 * Reduce a page to what a copy/markup reviewer needs: no script or style
 * bodies, no comments, no collapsed-whitespace padding. Tags are preserved
 * because the review rules are about structure and alt text as well as copy.
 */
function condenseMarkup(html) {
  return String(html || '')
    .replace(
      /<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      ' ',
    )
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(text, limit) {
  const t = String(text || '');
  if (t.length <= limit) return t;
  return `${t.slice(0, limit)} …[truncated ${t.length - limit} chars]`;
}

/**
 * Build a size-bounded review payload. Each page gets its own budget so a long
 * homepage cannot crowd the other pages out of the review entirely.
 */
function buildReviewPayload({ pages = {}, css = '', ...context }) {
  const html = {};
  for (const [name, source] of Object.entries(pages)) {
    if (!source) continue;
    html[name] = clip(condenseMarkup(source), REVIEW_LIMITS.perPage);
  }
  return {
    ...context,
    html,
    css_sample: clip(String(css || '').replace(/\s+/g, ' '), REVIEW_LIMITS.css),
  };
}

/**
 * Render a model-reported issue as a readable line.
 *
 * The prompt asks for string arrays, but the model returns objects shaped like
 * { message, fixes: [...] }. Interpolating those yielded "Gemini:
 * [object Object]" — worse than no review, since the finding still counted
 * against the score with its content discarded.
 */
function describeAiIssue(issue) {
  if (typeof issue === 'string') return issue.trim();
  if (issue === null || typeof issue !== 'object') return String(issue);
  const message =
    issue.message ||
    issue.issue ||
    issue.description ||
    issue.title ||
    JSON.stringify(issue);
  const rawWhere = Array.isArray(issue.fixes)
    ? issue.fixes.filter(Boolean).join(', ')
    : issue.fixes || issue.fix || issue.location || issue.selector || '';
  const where =
    typeof rawWhere === 'string' ? rawWhere : JSON.stringify(rawWhere);
  return where ? `${message} [${where}]` : String(message);
}

module.exports = {
  requestJson,
  modelCandidates,
  buildReviewPayload,
  condenseMarkup,
  describeAiIssue,
};
