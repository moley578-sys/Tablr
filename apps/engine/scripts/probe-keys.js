'use strict';

/**
 * Shared credentials for the probe lane (tax + UX polish).
 *
 * Intentionally separate from GEMINI_API_KEY / Tavily / Firecrawl so the
 * production extract path and the post-build probes never fight over quota.
 *
 * Resolution order:
 *   1. PROBE_GEMINI_API_KEY          (shared — preferred)
 *   2. TAX_PROBE_GEMINI_API_KEY      (tax lane alias)
 *   3. UX_PROBE_GEMINI_API_KEY       (ux lane alias)
 */

function probeGeminiApiKey(env = process.env) {
  return (
    String(env.PROBE_GEMINI_API_KEY || '').trim() ||
    String(env.TAX_PROBE_GEMINI_API_KEY || '').trim() ||
    String(env.UX_PROBE_GEMINI_API_KEY || '').trim() ||
    ''
  );
}

function probeGeminiModel(env = process.env) {
  return (
    String(env.PROBE_GEMINI_MODEL || '').trim() ||
    String(env.UX_PROBE_GEMINI_MODEL || '').trim() ||
    String(env.TAX_PROBE_GEMINI_MODEL || '').trim() ||
    'gemini-2.5-flash'
  );
}

module.exports = { probeGeminiApiKey, probeGeminiModel };
