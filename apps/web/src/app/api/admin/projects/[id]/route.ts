import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { readJobStatus } from "@/lib/engine/jobs";
import { canonicalPreviewUrl } from "@/lib/previews/persist";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const { data: owner } = await ctx.supabase
    .from("profiles")
    .select("id, email, display_name")
    .eq("id", project.owner_id)
    .maybeSingle();

  const { data: jobs } = await ctx.supabase
    .from("jobs")
    .select("id, status, stage, error, created_at, finished_at")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  const latestJob = jobs?.[0];
  const fileStatus = latestJob ? readJobStatus(latestJob.id) : null;

  const { data: purchase } = await ctx.supabase
    .from("build_purchases")
    .select("*")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: appointment } = await ctx.supabase
    .from("appointments")
    .select("*")
    .eq("project_id", id)
    .eq("status", "scheduled")
    .order("scheduled_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  return NextResponse.json({
    project,
    owner,
    jobs: jobs ?? [],
    engineStatus: fileStatus,
    purchase: purchase ?? null,
    appointment: appointment ?? null,
    previewUrl: canonicalPreviewUrl(id),
  });
}
