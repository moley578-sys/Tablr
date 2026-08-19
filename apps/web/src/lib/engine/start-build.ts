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

const REBUILD_BLOCKED = new Set(["rejected", "archived"]);

export async function startProjectBuild(opts: {
  projectId: string;
}): Promise<{ jobId: string; status: string } | { error: string; status: number }> {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, source_url, owner_id, status")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) return { error: "not found", status: 404 };
  if (!project.source_url) {
    return { error: "This restaurant has no source website to rebuild from.", status: 400 };
  }
  if (REBUILD_BLOCKED.has(project.status)) {
    return { error: "This project cannot be regenerated.", status: 400 };
  }

  const { data: active } = await admin
    .from("jobs")
    .select("id, status")
    .eq("project_id", opts.projectId)
    .in("status", ACTIVE_JOB_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (active) {
    return { jobId: active.id, status: active.status };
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

  const env = { ...process.env };
  delete env.STRIPE_PAYMENT_LINK;
  delete env.BUSINESS_NAME;
  delete env.USP;
  delete env.CONTACT_EMAIL;
  delete env.FORMSPREE_HASH;
  env.TABLR_CHECKOUT_URL = restaurantCheckoutUrl(opts.projectId);

  const child = spawn(
    process.execPath,
    [runnerScript(), dir, project.source_url],
    { detached: true, stdio: "ignore", env },
  );
  child.unref();

  return { jobId: job.id, status: "queued" };
}
