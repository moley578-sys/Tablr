import fs from "node:fs";
import path from "node:path";
import { distDir, enginePreviewsDir } from "@/lib/engine/jobs";
import { createAdminClient } from "@/lib/supabase/admin";

export { canonicalPreviewPath, canonicalPreviewUrl } from "@/lib/site-url";

const BLOCKED = new Set([
  ".env",
  ".env.local",
  "status.json",
  "build.log",
  "brand_colors.json",
]);

export function persistentPreviewDir(projectId: string): string {
  return path.join(enginePreviewsDir(), projectId);
}

export function previewIndexPath(projectId: string): string {
  return path.join(persistentPreviewDir(projectId), "index.html");
}

export function previewSourceDir(
  projectId: string,
  jobId?: string | null,
): string | null {
  if (fs.existsSync(previewIndexPath(projectId))) {
    return persistentPreviewDir(projectId);
  }
  if (jobId) {
    const dist = distDir(jobId);
    if (fs.existsSync(path.join(dist, "index.html"))) return dist;
  }
  return null;
}

export function walkFiles(root: string, prefix = ""): string[] {
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walkFiles(path.join(root, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

export function allowedPreviewRel(rel: string): string | null {
  const cleaned = rel.replace(/\\/g, "/").replace(/^\/+/, "") || "index.html";
  if (cleaned.split("/").includes("..")) return null;
  const base = path.posix.basename(cleaned).toLowerCase();
  if (BLOCKED.has(base)) return null;
  if (base.startsWith(".env")) return null;
  return cleaned;
}

const PREVIEW_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "of",
  "for",
  "company",
  "co",
  "llc",
  "inc",
  "restaurant",
  "cafe",
  "bar",
  "grill",
  "kitchen",
  "group",
  "home",
]);

export function restaurantPreviewTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !PREVIEW_STOPWORDS.has(token));
}

export function stampPreviewHtml(html: string, projectId: string): string {
  if (!projectId) return html;
  const stamped = `data-tablr-project="${projectId}"`;
  if (/data-tablr-project\s*=/i.test(html)) {
    return html.replace(/data-tablr-project\s*=\s*["'][^"']*["']/i, stamped);
  }
  if (/<html\b/i.test(html)) {
    return html.replace(/<html\b([^>]*)>/i, `<html$1 ${stamped}>`);
  }
  return html;
}

/** Refuse to show another restaurant's generated HTML under this project URL. */
export function previewHtmlBelongsToProject(
  html: string,
  projectId: string,
  restaurantName?: string | null,
): boolean {
  const stamped = html.match(/data-tablr-project\s*=\s*["']([^"']+)["']/i);
  if (stamped) return stamped[1].toLowerCase() === projectId.toLowerCase();
  if (!restaurantName) return true;
  const tokens = restaurantPreviewTokens(restaurantName);
  if (!tokens.length) return true;
  const hay = html.toLowerCase();
  return tokens.some((token) => hay.includes(token));
}

function allowCopyPath(srcPath: string): boolean {
  const base = path.basename(srcPath).toLowerCase();
  if (BLOCKED.has(base) || base.startsWith(".env")) return false;
  return true;
}

function isInside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function resolvePreviewFile(
  projectId: string,
  rel: string,
  jobId?: string | null,
): string | null {
  const safe = allowedPreviewRel(rel);
  if (!safe) return null;

  const persistRoot = path.resolve(persistentPreviewDir(projectId));
  const persist = path.resolve(persistRoot, ...safe.split("/"));
  if (isInside(persistRoot, persist) && fs.existsSync(persist) && fs.statSync(persist).isFile()) {
    return persist;
  }

  if (jobId) {
    const root = path.resolve(distDir(jobId));
    const file = path.resolve(root, ...safe.split("/"));
    if (isInside(root, file) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return file;
    }
  }
  return null;
}

/**
 * Copy this build's dist into the project-scoped preview store.
 * Replaces the snapshot on regenerate; never expires or archives the preview.
 */
export function persistProjectPreview(projectId: string, jobId: string): boolean {
  const src = distDir(jobId);
  if (!fs.existsSync(src)) return false;
  const dest = persistentPreviewDir(projectId);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true, filter: allowCopyPath });
  for (const rel of walkFiles(dest)) {
    if (!rel.toLowerCase().endsWith(".html")) continue;
    const full = path.join(dest, ...rel.split("/"));
    const html = fs.readFileSync(full, "utf8");
    fs.writeFileSync(full, stampPreviewHtml(html, projectId));
  }
  return true;
}

export async function ensureSiteArtifactsBucket() {
  const admin = createAdminClient();
  try {
    const { data, error } = await admin.storage.getBucket("site-artifacts");
    if (data && !error) return;
  } catch {
    // Upload will fail loudly if the bucket is missing.
  }
  const created = await admin.storage.createBucket("site-artifacts", {
    public: false,
  });
  if (
    created.error &&
    !/already exists|duplicate|exists/i.test(created.error.message || "")
  ) {
    // Ignore — a later upload error is the source of truth.
  }
}

export async function syncPreviewToStorage(projectId: string, jobId?: string | null) {
  const src = previewSourceDir(projectId, jobId);
  if (!src) return { uploaded: 0 };
  await ensureSiteArtifactsBucket();
  const admin = createAdminClient();
  let uploaded = 0;
  const failures: string[] = [];
  for (const rel of walkFiles(src)) {
    if (!allowedPreviewRel(rel)) continue;
    const full = path.join(src, ...rel.split("/"));
    const body = fs.readFileSync(full);
    const storagePath = `${projectId}/preview/${rel}`;
    const { error } = await admin.storage.from("site-artifacts").upload(storagePath, body, {
      upsert: true,
      contentType: contentTypeFor(rel),
    });
    if (error) failures.push(`${rel}: ${error.message}`);
    else uploaded += 1;
  }
  if (failures.length) {
    throw new Error(
      `Preview storage upload failed (${failures.length}): ${failures.slice(0, 3).join("; ")}`,
    );
  }
  return { uploaded };
}

export function contentTypeFor(rel: string): string {
  const ext = path.extname(rel).toLowerCase();
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".txt": "text/plain; charset=utf-8",
    ".webmanifest": "application/manifest+json",
  };
  return types[ext] || "application/octet-stream";
}

export async function loadPreviewFromStorage(
  projectId: string,
  rel: string,
): Promise<{ body: Buffer; type: string } | null> {
  const safe = allowedPreviewRel(rel);
  if (!safe) return null;
  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from("site-artifacts")
    .download(`${projectId}/preview/${safe}`);
  if (error || !data) {
    const listed = await admin.storage
      .from("site-artifacts")
      .list(`${projectId}/preview`, { search: path.posix.basename(safe) });
    const hit = listed.data?.find((entry) => entry.name === path.posix.basename(safe));
    if (!hit) return null;
    const retry = await admin.storage
      .from("site-artifacts")
      .download(`${projectId}/preview/${safe}`);
    if (retry.error || !retry.data) return null;
    const buf = Buffer.from(await retry.data.arrayBuffer());
    return { body: buf, type: contentTypeFor(safe) };
  }
  const buf = Buffer.from(await data.arrayBuffer());
  return { body: buf, type: contentTypeFor(safe) };
}

function isStorageFolder(entry: { id?: string | null; metadata?: unknown }): boolean {
  return entry.id == null || entry.metadata == null;
}

/** Recursively list relative paths under `${projectId}/preview/`. */
export async function listPreviewRelsFromStorage(projectId: string): Promise<string[]> {
  const admin = createAdminClient();
  const root = `${projectId}/preview`;
  const out: string[] = [];

  async function walk(prefix: string, relPrefix: string) {
    const { data, error } = await admin.storage.from("site-artifacts").list(prefix, {
      limit: 1000,
      sortBy: { column: "name", order: "asc" },
    });
    if (error || !data?.length) return;
    for (const entry of data) {
      if (!entry?.name || entry.name === ".emptyFolderPlaceholder") continue;
      const nextPrefix = `${prefix}/${entry.name}`;
      const nextRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (isStorageFolder(entry)) {
        await walk(nextPrefix, nextRel);
        continue;
      }
      if (allowedPreviewRel(nextRel)) out.push(nextRel);
    }
  }

  await walk(root, "");
  return out;
}

/** Full preview bundle from Supabase (for GitHub sync on serverless hosts). */
export async function loadPreviewBundleFromStorage(
  projectId: string,
): Promise<{ rel: string; body: Buffer }[]> {
  const rels = await listPreviewRelsFromStorage(projectId);
  const files: { rel: string; body: Buffer }[] = [];
  for (const rel of rels) {
    const loaded = await loadPreviewFromStorage(projectId, rel);
    if (loaded) files.push({ rel, body: loaded.body });
  }
  return files;
}

/** Write a stored preview file back to the project persist dir after a host restart. */
export function hydratePersistentPreviewFile(
  projectId: string,
  rel: string,
  body: Buffer,
) {
  const safe = allowedPreviewRel(rel);
  if (!safe) return;
  const persistRoot = path.resolve(persistentPreviewDir(projectId));
  const dest = path.resolve(persistRoot, ...safe.split("/"));
  if (!isInside(persistRoot, dest)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, body);
}

export async function finalizePersistentPreview(opts: {
  projectId: string;
  jobId: string;
  hadPreview: boolean;
}) {
  persistProjectPreview(opts.projectId, opts.jobId);
  await syncPreviewToStorage(opts.projectId, opts.jobId);
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("preview_status, preview_generated_at")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) return;
  // Regeneration must not un-archive. An admin restore reactivates the same URL.
  if (project.preview_status === "archived") return;
  const now = new Date().toISOString();
  await admin
    .from("projects")
    .update({
      preview_regenerated_at: now,
      preview_generated_at: project.preview_generated_at || now,
    })
    .eq("id", opts.projectId);
}
