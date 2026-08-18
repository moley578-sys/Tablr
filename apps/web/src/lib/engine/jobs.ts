import fs from "node:fs";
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

/**
 * Where the autonomous engine writes per-build job folders. In dev the web app
 * runs from apps/web, so the engine lives one level up at apps/engine (a
 * junction into Web-design-main). Overridable for other deployments.
 */
export function engineJobsDir(): string {
  return (
    process.env.TABLR_ENGINE_JOBS_DIR ||
    path.resolve(process.cwd(), "..", "engine", "jobs")
  );
}

export function jobDir(jobId: string): string {
  return path.join(engineJobsDir(), jobId);
}

export function distDir(jobId: string): string {
  return path.join(jobDir(jobId), "dist");
}

/** Path to the Node runner that drives extract + generate for one job. */
export function runnerScript(): string {
  return path.resolve(process.cwd(), "scripts", "engine-build.cjs");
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
