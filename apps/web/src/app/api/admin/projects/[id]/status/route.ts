import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { canonicalPreviewPath } from "@/lib/site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    .select("id, status, stage, error")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ status: "none" });
  }

  const status = job.status || "queued";
  const stage = job.stage || "";

  const pctMap: Record<string, number> = {
    queued: 5,
    scraping: 25,
    generating: 55,
    polishing: 75,
    verifying: 85,
    done: 100,
    failed: 0,
  };

  const pct = pctMap[status] ?? 50;
  const previewUrl = status === "done" ? canonicalPreviewPath(id) : undefined;

  return NextResponse.json({ status, stage, pct, previewUrl, error: job.error });
}
