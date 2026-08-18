import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createClient } from "@/lib/supabase/server";
import { jobDir, runnerScript } from "@/lib/engine/jobs";

import { PROJECT_STATUS } from "@/lib/projects/status";

const ACTIVE_JOB_STATUSES = [
  "queued",
  "scraping",
  "generating",
  "polishing",
  "verifying",
];

const REBUILD_ALLOWED = [
  "draft",
  "generating",
  "generated",
  "preview",
  "customer_review",
  "changes_requested",
];

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, source_url, owner_id, status")
    .eq("id", id)
    .maybeSingle();

  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (project.owner_id !== user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  if (!REBUILD_ALLOWED.includes(project.status)) {
    return NextResponse.json(
      { error: "Build cannot be started in the current project state" },
      { status: 400 },
    );
  }

  // Reuse an in-flight build instead of stacking a second engine run.
  const { data: active } = await supabase
    .from("jobs")
    .select("id, status")
    .eq("project_id", id)
    .in("status", ACTIVE_JOB_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (active) {
    return NextResponse.json({ jobId: active.id, status: active.status });
  }

  const { data: job, error } = await supabase
    .from("jobs")
    .insert({
      project_id: id,
      owner_id: user.id,
      status: "queued",
      stage: "Queued",
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error || !job) {
    return NextResponse.json(
      { error: error?.message || "could not create job" },
      { status: 500 },
    );
  }

  await supabase
    .from("projects")
    .update({ status: PROJECT_STATUS.GENERATING })
    .eq("id", id);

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

  const child = spawn(
    process.execPath,
    [runnerScript(), dir, project.source_url],
    { detached: true, stdio: "ignore", env: process.env },
  );
  child.unref();

  return NextResponse.json({ jobId: job.id, status: "queued" });
}
