import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createAdminClient } from "@/lib/supabase/admin";
import { jobDir, runnerScript } from "@/lib/engine/jobs";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { restaurantCheckoutUrl } from "@/lib/stripe/restaurant";

const ACTIVE_JOB_STATUSES = [
  "queued",
  "scraping",
  "generating",
  "polishing",
  "verifying",
];
/** Brochure crawls can run several minutes; replace stuck scrapes sooner. */
const ACTIVE_JOB_STALE_MS = 8 * 60 * 1000;
/** Queued with no engine accept should not block retries for long. */
const QUEUED_STALE_MS = 90 * 1000;

const REBUILD_BLOCKED = new Set(["rejected", "archived"]);

/**
 * Dispatch the build to a remote engine server via HTTP.
 * The engine runs the full pipeline and posts results back to Supabase.
 */
async function dispatchRemoteBuild(opts: {
  engineUrl: string;
  sourceUrl: string;
  jobId: string;
  projectId: string;
}) {
  const callbackUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(
    /\/$/,
    "",
  );
  const body = JSON.stringify({
    url: opts.sourceUrl,
    job_id: opts.jobId,
    project_id: opts.projectId,
    callback_url: callbackUrl,
    supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    supabase_service_key: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  });

  const res = await fetch(`${opts.engineUrl}/api/remote-build`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Engine server returned ${res.status}: ${text.slice(0, 200)}`,
    );
  }

  return res.json();
}

/**
 * Spawn the build runner as a local child process.
 * Only works on persistent servers (dev, VPS) — NOT Vercel serverless.
 */
function spawnLocalBuild(opts: {
  dir: string;
  sourceUrl: string;
  projectId: string;
}) {
  const env = { ...process.env };
  delete env.STRIPE_PAYMENT_LINK;
  delete env.BUSINESS_NAME;
  delete env.USP;
  delete env.CONTACT_EMAIL;
  delete env.FORMSPREE_HASH;
  env.TABLR_CHECKOUT_URL = restaurantCheckoutUrl(opts.projectId);

  const child = spawn(
    process.execPath,
    [runnerScript(), opts.dir, opts.sourceUrl],
    { detached: true, stdio: "ignore", env },
  );
  child.unref();
}

export async function startProjectBuild(opts: {
  projectId: string;
  /** When true (admin Quick Generate), replace any in-flight job immediately. */
  force?: boolean;
}): Promise<
  { jobId: string; status: string } | { error: string; status: number }
> {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, source_url, owner_id, status")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) return { error: "not found", status: 404 };
  if (!project.source_url) {
    return {
      error: "This restaurant has no source website to rebuild from.",
      status: 400,
    };
  }
  if (REBUILD_BLOCKED.has(project.status)) {
    return { error: "This project cannot be regenerated.", status: 400 };
  }

  const { data: active } = await admin
    .from("jobs")
    .select("id, status, created_at, started_at")
    .eq("project_id", opts.projectId)
    .in("status", ACTIVE_JOB_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (active) {
    const activeAt = Date.parse(
      String(active.started_at || active.created_at || ""),
    );
    const ageMs = Number.isFinite(activeAt) ? Date.now() - activeAt : 0;
    const staleLimit =
      active.status === "queued" ? QUEUED_STALE_MS : ACTIVE_JOB_STALE_MS;
    const isStale = ageMs > staleLimit;
    if (!opts.force && !isStale) {
      return { jobId: active.id, status: active.status };
    }
    await admin
      .from("jobs")
      .update({
        status: "failed",
        stage: "Timed out",
        error: opts.force
          ? "Replaced by a new admin generate run."
          : "A previous build was stuck without progress and was replaced by a new run.",
        finished_at: new Date().toISOString(),
      })
      .eq("id", active.id);
  }

  const { data: job, error } = await admin
    .from("jobs")
    .insert({
      project_id: opts.projectId,
      owner_id: project.owner_id,
      status: "queued",
      stage: "Queued",
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !job) {
    return { error: error?.message || "could not create job", status: 500 };
  }

  await admin
    .from("projects")
    .update({ status: PROJECT_STATUS.GENERATING })
    .eq("id", opts.projectId);

  const engineUrl = (process.env.TABLR_ENGINE_URL || "").trim();
  const isServerless =
    !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;

  if (engineUrl) {
    // Remote engine server — works on both Vercel and local
    try {
      await dispatchRemoteBuild({
        engineUrl,
        sourceUrl: project.source_url,
        jobId: job.id,
        projectId: opts.projectId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await admin
        .from("jobs")
        .update({ status: "failed", error: `Engine dispatch failed: ${msg}` })
        .eq("id", job.id);
      await admin
        .from("projects")
        .update({ status: PROJECT_STATUS.DRAFT })
        .eq("id", opts.projectId);
      return {
        error: `Could not reach engine server: ${msg}`,
        status: 502,
      };
    }
  } else if (isServerless) {
    // Serverless with no engine URL — can't spawn, fail clearly
    await admin
      .from("jobs")
      .update({
        status: "failed",
        error:
          "No engine server configured. Set TABLR_ENGINE_URL to point to a running engine instance.",
      })
      .eq("id", job.id);
    await admin
      .from("projects")
      .update({ status: PROJECT_STATUS.DRAFT })
      .eq("id", opts.projectId);
    return {
      error:
        "Engine is not configured for serverless deployment. Set TABLR_ENGINE_URL.",
      status: 503,
    };
  } else {
    // Local / VPS — spawn the build runner as before
    const dir = jobDir(job.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "status.json"),
      JSON.stringify(
        {
          status: "queued",
          stage: "Queued",
          pct: 5,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    spawnLocalBuild({
      dir,
      sourceUrl: project.source_url,
      projectId: opts.projectId,
    });
  }

  return { jobId: job.id, status: "queued" };
}
