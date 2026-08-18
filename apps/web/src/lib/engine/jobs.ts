import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type EngineJobStatus = {
  status:
    | "queued"
    | "scraping"
    | "generating"
    | "polishing"
    | "verifying"
    | "done"
    | "failed";
  stage?: string;
  pct?: number;
  error?: string;
  preview?: string;
  updatedAt?: string;
};

function isDir(candidate: string): boolean {
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function looksLikeEngineRoot(candidate: string): boolean {
  return (
    fs.existsSync(path.join(candidate, "scripts", "generate.js")) ||
    isDir(path.join(candidate, "previews")) ||
    isDir(path.join(candidate, "jobs"))
  );
}

/**
 * Web-design-main / apps/engine. Next may start from apps/web or the repo root.
 */
export function engineRoot(): string {
  if (process.env.TABLR_ENGINE_ROOT) {
    return path.resolve(process.env.TABLR_ENGINE_ROOT);
  }
  const cwd = process.cwd();
  const candidates = [
    path.resolve(cwd, "..", "engine"),
    path.resolve(cwd, "engine"),
    path.resolve(cwd, "..", "Web-design-main"),
    path.resolve(cwd, "Web-design-main"),
    path.resolve(cwd, "..", "..", "Web-design-main"),
  ];
  const match = candidates.find(looksLikeEngineRoot);
  return match || candidates[0];
}

export function engineJobsDir(): string {
  if (process.env.TABLR_ENGINE_JOBS_DIR) {
    return path.resolve(process.env.TABLR_ENGINE_JOBS_DIR);
  }
  return path.join(engineRoot(), "jobs");
}

export function enginePreviewsDir(): string {
  if (process.env.TABLR_PREVIEW_DIR) {
    return path.resolve(process.env.TABLR_PREVIEW_DIR);
  }
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join(os.tmpdir(), "tablr-previews");
  }
  return path.join(engineRoot(), "previews");
}

export function jobDir(jobId: string): string {
  return path.join(engineJobsDir(), jobId);
}

export function distDir(jobId: string): string {
  return path.join(jobDir(jobId), "dist");
}

export function distHasIndex(jobId: string): boolean {
  return fs.existsSync(path.join(distDir(jobId), "index.html"));
}

/** Path to the Node runner that drives extract + generate for one job. */
export function runnerScript(): string {
  const fromCwd = path.resolve(process.cwd(), "scripts", "engine-build.cjs");
  if (fs.existsSync(fromCwd)) return fromCwd;
  return path.resolve(process.cwd(), "apps", "web", "scripts", "engine-build.cjs");
}

/** Reads the live status.json the runner keeps updating, or null if missing. */
export function readJobStatus(jobId: string): EngineJobStatus | null {
  try {
    const raw = fs.readFileSync(
      path.join(jobDir(jobId), "status.json"),
      "utf8",
    );
    return JSON.parse(raw) as EngineJobStatus;
  } catch {
    return null;
  }
}
