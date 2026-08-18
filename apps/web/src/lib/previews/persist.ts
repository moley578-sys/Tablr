import fs from "node:fs";
import path from "node:path";
import { distDir } from "@/lib/engine/jobs";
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
  const root =
    process.env.TABLR_PREVIEW_DIR ||
    path.resolve(process.cwd(), "..", "engine", "previews");
  return path.join(root, projectId);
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
  return true;
}

export async function syncPreviewToStorage(projectId: string, jobId: string) {
  const src = distDir(jobId);
  if (!fs.existsSync(src)) return;
  const admin = createAdminClient();
  for (const rel of walkFiles(src)) {
    if (!allowedPreviewRel(rel)) continue;
    const full = path.join(src, ...rel.split("/"));
    const body = fs.readFileSync(full);
    const storagePath = `${projectId}/preview/${rel}`;
    await admin.storage.from("site-artifacts").upload(storagePath, body, {
      upsert: true,
      contentType: contentTypeFor(rel),
    });
  }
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
  if (error || !data) return null;
  const buf = Buffer.from(await data.arrayBuffer());
  return { body: buf, type: contentTypeFor(safe) };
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
  try {
    await syncPreviewToStorage(opts.projectId, opts.jobId);
  } catch {
    // Disk copy is enough for this host; storage is extra durability.
  }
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
