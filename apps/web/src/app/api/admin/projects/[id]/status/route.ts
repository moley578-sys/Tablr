import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { canonicalPreviewPath } from "@/lib/site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IN_PROGRESS = new Set([
  "queued",
  "scraping",
  "generating",
  "polishing",
  "verifying",
]);

/** If the engine dies mid-scrape, jobs never leave 25%. Fail them so UI can retry. */
const STALE_JOB_MS = 8 * 60 * 1000;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const admin = createAdminClient();

  const { data: job } = await admin
    .from("jobs")
    .select("id, status, stage, error, started_at, updated_at, created_at")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ status: "none" });
  }

  let status = job.status || "queued";
  let stage = job.stage || "";
  let error = job.error || undefined;

  if (IN_PROGRESS.has(status)) {
    const stamp = Date.parse(
      String(job.updated_at || job.started_at || job.created_at || ""),
    );
    if (Number.isFinite(stamp) && Date.now() - stamp > STALE_JOB_MS) {
      const failMsg =
        "Build stalled while reading the site (no engine progress for 8+ minutes). Click Generate again.";
      await admin
        .from("jobs")
        .update({
          status: "failed",
          stage: "Timed out",
          error: failMsg,
          finished_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      status = "failed";
      stage = "Timed out";
      error = failMsg;
    }
  }

  const pctMap: Record<string, number> = {
    queued: 5,
    scraping: 25,
    generating: 55,
    polishing: 75,
    verifying: 85,
    done: 100,
    failed: 0,
  };

  let pct = pctMap[status] ?? 50;
  const stillMatch = /(\d+)\s*s\)\s*$/.exec(stage);
  if (status === "scraping" && stillMatch) {
    const seconds = Number(stillMatch[1]);
    if (Number.isFinite(seconds)) {
      pct = Math.min(48, 25 + Math.floor(seconds / 25));
    }
  } else if (status === "generating" && stillMatch) {
    const seconds = Number(stillMatch[1]);
    if (Number.isFinite(seconds)) {
      pct = Math.min(80, 55 + Math.floor(seconds / 25));
    }
  }

  const previewUrl = status === "done" ? canonicalPreviewPath(id) : undefined;

  return NextResponse.json({
    status,
    stage,
    pct,
    previewUrl,
    error,
  });
}
