#!/usr/bin/env node
/**
 * Tablr — optional GitHub delivery sync (Phase 5 hook, invoked from server
 * Stage 6 only when GITHUB_TOKEN + GITHUB_REPO are configured).
 *
 * Uploads the generated `dist/` of the current job to a GitHub repository via
 * the Contents API. It is intentionally conservative:
 *   - Runs only when explicitly configured; otherwise prints a `skipped` status.
 *   - Never throws / never exits non-zero, so it can never break the pipeline.
 *   - Prints a single JSON object to stdout describing the outcome.
 *
 * Env:
 *   GITHUB_TOKEN   Personal access token / fine-grained token (required)
 *   GITHUB_REPO    "owner/name" (required)
 *   GITHUB_BRANCH  Target branch (default: "main")
 *   GITHUB_DIST    Directory to upload (default: cwd/dist)
 *   GITHUB_PREFIX  Optional path prefix inside the repo (default: "")
 */

const fs = require('fs');
const path = require('path');

function out(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function main() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const repo = (process.env.GITHUB_REPO || '').trim();
  const branch = (process.env.GITHUB_BRANCH || 'main').trim();
  const prefix = (process.env.GITHUB_PREFIX || '').replace(/^\/+|\/+$/g, '');
  const distDir = process.env.GITHUB_DIST
    ? path.resolve(process.env.GITHUB_DIST)
    : path.join(process.cwd(), 'dist');

  if (!token || !repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return out({
      status: 'skipped',
      reason: 'GITHUB_TOKEN and GITHUB_REPO (owner/name) are required for sync.',
    });
  }
  if (typeof fetch !== 'function') {
    return out({
      status: 'skipped',
      reason: 'Global fetch unavailable (requires Node 18+).',
    });
  }
  if (!fs.existsSync(distDir)) {
    return out({ status: 'error', reason: `dist directory not found: ${distDir}` });
  }

  const files = fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);

  if (!files.length) {
    return out({ status: 'error', reason: 'dist directory is empty.' });
  }

  const apiBase = `https://api.github.com/repos/${repo}/contents`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'tablr-engine',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const pushed = [];
  const failed = [];

  for (const name of files) {
    const repoPath = [prefix, name].filter(Boolean).join('/');
    const url = `${apiBase}/${encodeURIComponent(repoPath).replace(/%2F/g, '/')}`;
    const content = fs.readFileSync(path.join(distDir, name)).toString('base64');

    try {
      // Look up the existing file sha (required to update in place).
      let sha;
      const head = await fetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers });
      if (head.status === 200) {
        const meta = await head.json();
        sha = meta && meta.sha;
      }

      const res = await fetch(url, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `chore(tablr): sync ${repoPath}`,
          content,
          branch,
          ...(sha ? { sha } : {}),
        }),
      });

      if (res.ok) {
        pushed.push(repoPath);
      } else {
        const body = await res.text().catch(() => '');
        failed.push({ path: repoPath, status: res.status, detail: body.slice(0, 200) });
      }
    } catch (err) {
      failed.push({ path: repoPath, error: String(err && err.message ? err.message : err) });
    }
  }

  out({
    status: failed.length ? (pushed.length ? 'partial' : 'error') : 'ok',
    repo,
    branch,
    pushed,
    failed,
  });
}

main().catch((err) => {
  // Never break the pipeline — report and exit 0.
  out({ status: 'error', reason: String(err && err.message ? err.message : err) });
});
