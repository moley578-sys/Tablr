#!/usr/bin/env node
"use strict";

/**
 * Publish a local engine preview folder to Supabase storage so Vercel can serve it.
 * Usage: node apps/web/scripts/publish-preview.cjs <projectId>
 */

const fs = require("node:fs");
const path = require("node:path");
const { createClient } = require("@supabase/supabase-js");

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnv(path.join(__dirname, "..", ".env.local"));
loadEnv(path.join(__dirname, "..", "..", "..", ".env.local"));

const projectId = process.argv[2];
if (!projectId) {
  console.error("usage: node publish-preview.cjs <projectId>");
  process.exit(1);
}

const previewDir = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "Web-design-main",
  "previews",
  projectId,
);

const SHORT_USP = "Tacos, burritos, and plates made to order — house salsas and seasoned meats.";

function polishHtml(html) {
  return html
    .replace(/Exploring Authentic Mexican Cooking Classes/g, SHORT_USP)
    .replace(/Authentic Mexican Tacos &amp; Burritos/g, SHORT_USP)
    .replace(/Authentic Mexican Tacos & Burritos/g, SHORT_USP);
}

function walk(dir, prefix = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function contentTypeFor(rel) {
  const ext = path.extname(rel).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  };
  return types[ext] || "application/octet-stream";
}

(async () => {
  if (!fs.existsSync(path.join(previewDir, "index.html"))) {
    throw new Error(`No preview at ${previewDir}`);
  }

  let polished = 0;
  for (const rel of walk(previewDir)) {
    if (!rel.endsWith(".html")) continue;
    const full = path.join(previewDir, ...rel.split("/"));
    const before = fs.readFileSync(full, "utf8");
    const after = polishHtml(before);
    if (after !== before) {
      fs.writeFileSync(full, after);
      polished += 1;
    }
  }
  console.log(`polished ${polished} html files`);

  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (!url || !key) throw new Error("Missing Supabase service role env");

  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await admin.storage.createBucket("site-artifacts", { public: false }).catch(() => {});

  const files = walk(previewDir).filter((rel) => {
    const base = path.posix.basename(rel).toLowerCase();
    return ![".env", "status.json", "build.log", "brand_colors.json", "ux-probe.json"].includes(base);
  });

  let uploaded = 0;
  const failures = [];
  for (const rel of files) {
    const body = fs.readFileSync(path.join(previewDir, ...rel.split("/")));
    const { error } = await admin.storage.from("site-artifacts").upload(
      `${projectId}/preview/${rel}`,
      body,
      { upsert: true, contentType: contentTypeFor(rel) },
    );
    if (error) failures.push(`${rel}: ${error.message}`);
    else uploaded += 1;
  }
  console.log(`uploaded ${uploaded}/${files.length}`);
  if (failures.length) {
    console.error(failures.slice(0, 8).join("\n"));
    process.exit(1);
  }
})().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
