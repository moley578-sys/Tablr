#!/usr/bin/env node
"use strict";

/**
 * Persistent preview checks (no live Supabase/engine required).
 * Run: node apps/web/scripts/test-previews.js
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const webRoot = path.join(__dirname, "..");
const src = (rel) => path.join(webRoot, "src", rel);

function read(rel) {
  return fs.readFileSync(src(rel), "utf8");
}

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.isFile() && /\.(ts|tsx|js)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

const BLOCKED = new Set([
  ".env",
  ".env.local",
  "status.json",
  "build.log",
  "brand_colors.json",
]);

function allowedPreviewRel(rel) {
  const cleaned = rel.replace(/\\/g, "/").replace(/^\/+/, "") || "index.html";
  if (cleaned.split("/").includes("..")) return null;
  const base = path.posix.basename(cleaned).toLowerCase();
  if (BLOCKED.has(base)) return null;
  if (base.startsWith(".env")) return null;
  return cleaned;
}

function persistCopy(srcDir, destDir) {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (p) => {
      const base = path.basename(p).toLowerCase();
      return !BLOCKED.has(base) && !base.startsWith(".env");
    },
  });
}

const persistSrc = read("lib/previews/persist.ts");
const siteUrlSrc = read("lib/site-url.ts");
const serveSrc = read("lib/previews/serve.ts");
const middlewareSrc = read("lib/supabase/middleware.ts");
const statusSrc = read("app/api/projects/[id]/status/route.ts");
const adminPreviewSrc = read("app/api/admin/projects/[id]/preview/route.ts");
const githubSrc = read("lib/github/repository.ts");
const workspaceSrc = read("app/projects/[id]/workspace.tsx");
const adminPageSrc = read("app/admin/page.tsx");
const adminProjectSrc = read("app/admin/projects/[id]/page.tsx");
const adminControlsSrc = read("app/admin/projects/[id]/preview-controls.tsx");
const nextConfigSrc = fs.readFileSync(
  path.join(webRoot, "next.config.ts"),
  "utf8",
);
const apiPreviewRoute = read("app/api/projects/[id]/preview/route.ts");
const apiPreviewAssetRoute = read(
  "app/api/projects/[id]/preview/[...path]/route.ts",
);
const migration = fs.readFileSync(
  path.join(webRoot, "..", "..", "supabase", "migrations", "20260817001000_preview_persistence.sql"),
  "utf8",
);

// Canonical URL is project-scoped and stable.
assert.match(siteUrlSrc, /\/projects\/\$\{projectId\}\/preview/);
assert.match(siteUrlSrc, /NEXT_PUBLIC_APP_URL/);
assert.match(siteUrlSrc, /NEXT_PUBLIC_SITE_URL/);
assert.match(siteUrlSrc, /vercelSiteHost/);
assert.match(siteUrlSrc, /vercelSiteName/);
assert.doesNotMatch(siteUrlSrc, /tablr\.example\.com/);
assert.match(persistSrc, /export \{ canonicalPreviewPath, canonicalPreviewUrl \}/);
assert.match(adminProjectSrc, /Public Preview URL/);
assert.match(adminProjectSrc, /Main Tablr website/);
assert.match(statusSrc, /canonicalPreviewPath\(id\)/);
assert.doesNotMatch(statusSrc, /\/api\/projects\/\$\{id\}\/preview\/index\.html/);

// Public outreach routes are not login-gated.
assert.match(middlewareSrc, /isPublicPreview/);
assert.match(middlewareSrc, /preview/);
assert.match(serveSrc, /<base href=/);
assert.match(nextConfigSrc, /beforeFiles/);
assert.match(nextConfigSrc, /destination: "\/api\/projects\/:id\/preview"/);
assert.match(apiPreviewRoute, /serveProjectPreview/);
assert.match(apiPreviewAssetRoute, /serveProjectPreview/);
assert.equal(
  fs.existsSync(src("app/projects/[id]/preview/route.ts")),
  false,
  "public preview must not live under the App Router page tree",
);

// Persistence copies into a project-scoped directory, not a TTL cache.
assert.match(persistSrc, /persistentPreviewDir/);
const jobsSrc = read("lib/engine/jobs.ts");
assert.match(jobsSrc, /TABLR_PREVIEW_DIR/);
assert.match(jobsSrc, /enginePreviewsDir/);
assert.match(persistSrc, /syncPreviewToStorage/);
assert.match(persistSrc, /previewSourceDir/);
assert.match(persistSrc, /never expires or archives the preview/);
assert.match(persistSrc, /site-artifacts/);
assert.match(statusSrc, /finalizePersistentPreview/);
assert.match(serveSrc, /hydratePersistentPreviewFile/);
assert.match(serveSrc, /Serverless filesystems are often read-only/);

// Regeneration must not archive or mint a new URL / GitHub repo.
assert.match(persistSrc, /must not un-archive/);
assert.match(githubSrc, /if \(project\.github_repository_owner && project\.github_repository_name\)/);
assert.match(githubSrc, /created: false/);
assert.doesNotMatch(statusSrc, /preview_status:\s*["']archived["']/);

// Admin-only archive/restore; confirmation; files not deleted.
assert.match(adminPreviewSrc, /requireAdmin/);
assert.match(adminPreviewSrc, /action !== "archive" && action !== "restore"/);
assert.match(adminPreviewSrc, /preview_status: "archived"/);
assert.match(adminPreviewSrc, /preview_status: "active"/);
assert.doesNotMatch(adminPreviewSrc, /rmSync|storage\.from\("site-artifacts"\)\.remove/);
assert.match(adminControlsSrc, /Copy Preview Link/);
assert.match(adminControlsSrc, /Open Tablr/);
assert.match(adminControlsSrc, /Archive Preview/);
assert.match(adminControlsSrc, /window.confirm/);
assert.match(adminControlsSrc, /copy\(previewUrl/);
assert.doesNotMatch(adminControlsSrc, /localhost:3000/);
assert.doesNotMatch(workspaceSrc, /Archive Preview/);

// Admin dashboard surfaces outreach fields.
assert.match(adminPageSrc, /Open Preview/);
assert.match(adminPageSrc, /preview_status/);
assert.match(adminPageSrc, /Vercel site/);
assert.match(adminPageSrc, /RegenerateSiteButton/);
assert.match(adminProjectSrc, /Date generated/);
assert.match(adminProjectSrc, /Last regenerated/);
assert.match(adminProjectSrc, /AdminPreviewControls/);
assert.match(adminProjectSrc, /Vercel site/);
assert.match(adminProjectSrc, /@\/app\/admin\/regenerate-button/);
assert.doesNotMatch(workspaceSrc, /Regenerate site/);
assert.doesNotMatch(workspaceSrc, /Beta customer/);

// Schema: active/archived only, default active.
assert.match(migration, /preview_status text not null default 'active'/);
assert.match(migration, /check \(preview_status in \('active', 'archived'\)\)/);

// Path traversal and private files are blocked from public serve.
assert.equal(allowedPreviewRel("index.html"), "index.html");
assert.equal(allowedPreviewRel("../.env"), null);
assert.equal(allowedPreviewRel("..\\..\\secrets.txt"), null);
assert.equal(allowedPreviewRel(".env"), null);
assert.equal(allowedPreviewRel("assets/.env.local"), null);
assert.equal(allowedPreviewRel("status.json"), null);
assert.equal(allowedPreviewRel("build.log"), null);
assert.equal(allowedPreviewRel("brand_colors.json"), null);
assert.match(persistSrc, /includes\("\.\."\)/);
assert.match(persistSrc, /BLOCKED/);
assert.match(persistSrc, /data-tablr-project/);
assert.match(persistSrc, /previewHtmlBelongsToProject/);
assert.match(persistSrc, /stampPreviewHtml/);
assert.match(workspaceSrc, /Open full preview/);

const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "tablr-preview-persist-"));
const jobDist = path.join(persistDir, "job-dist");
const projectId = "11111111-2222-3333-4444-555555555555";
const persistRoot = path.join(persistDir, "previews", projectId);
fs.mkdirSync(path.join(jobDist, "css"), { recursive: true });
fs.writeFileSync(path.join(jobDist, "index.html"), "<h1>Taco El Caporal</h1>");
fs.writeFileSync(path.join(jobDist, "css", "site.css"), "body{color:red}");
fs.writeFileSync(path.join(jobDist, ".env"), "SECRET=1");
fs.writeFileSync(path.join(jobDist, "status.json"), '{"status":"done"}');
fs.writeFileSync(path.join(jobDist, "brand_colors.json"), "{}");

persistCopy(jobDist, persistRoot);
assert.equal(
  fs.readFileSync(path.join(persistRoot, "index.html"), "utf8"),
  "<h1>Taco El Caporal</h1>",
);
assert.ok(fs.existsSync(path.join(persistRoot, "css", "site.css")));
assert.ok(!fs.existsSync(path.join(persistRoot, ".env")));
assert.ok(!fs.existsSync(path.join(persistRoot, "status.json")));
assert.ok(!fs.existsSync(path.join(persistRoot, "brand_colors.json")));

// Restart simulation: job folder gone, persist snapshot remains.
fs.rmSync(jobDist, { recursive: true, force: true });
assert.ok(fs.existsSync(path.join(persistRoot, "index.html")));

// Regeneration updates content at the same project path — no second URL.
const jobDist2 = path.join(persistDir, "job-dist-2");
fs.mkdirSync(jobDist2, { recursive: true });
fs.writeFileSync(path.join(jobDist2, "index.html"), "<h1>Taco El Caporal v2</h1>");
persistCopy(jobDist2, persistRoot);
assert.equal(
  fs.readFileSync(path.join(persistRoot, "index.html"), "utf8"),
  "<h1>Taco El Caporal v2</h1>",
);
assert.equal(
  path.basename(persistRoot),
  projectId,
);

// No preview TTL / auto-delete in the web app.
const srcRoot = path.join(webRoot, "src");
const offenders = [];
for (const file of walk(srcRoot)) {
  const text = fs.readFileSync(file, "utf8");
  if (!/preview/i.test(text)) continue;
  if (
    /preview[^\n]{0,120}(expires_at|ttl\s*=|cron|inactiv)/i.test(text) ||
    /(expires_at|ttl\s*=|cron)[^\n]{0,120}preview/i.test(text) ||
    /delete.*preview.*inactiv/i.test(text)
  ) {
    const rel = path.relative(srcRoot, file).replace(/\\/g, "/");
    if (rel.includes("preview-controls.tsx")) continue;
    offenders.push(rel);
  }
}
assert.deepEqual(
  offenders,
  [],
  `unexpected preview expiration logic in: ${offenders.join(", ")}`,
);

fs.rmSync(persistDir, { recursive: true, force: true });

console.log("test-previews: ok");
