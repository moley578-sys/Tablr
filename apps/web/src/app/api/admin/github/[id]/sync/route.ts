import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { syncProjectDistToGitHub } from "@/lib/github/repository";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const forceNew = Boolean(body?.forceNew);

  const { data: job } = await ctx.supabase
    .from("jobs")
    .select("id")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ error: "No build found" }, { status: 404 });
  }

  try {
    const result = await syncProjectDistToGitHub(id, job.id, { forceNew });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 },
    );
  }
}
