import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { canonicalPreviewPath } from "@/lib/previews/persist";

export async function GET(req: Request) {
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const month = url.searchParams.get("month"); // YYYY-MM

  let from: string;
  let to: string;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    from = new Date(Date.UTC(y, m - 1, 1)).toISOString();
    to = new Date(Date.UTC(y, m, 1)).toISOString();
  } else {
    const now = new Date();
    from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    to = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  }

  const { data: appointments, error } = await ctx.supabase
    .from("appointments")
    .select(
      "id, project_id, owner_id, restaurant_name, scheduled_at, duration_minutes, status",
    )
    .gte("scheduled_at", from)
    .lt("scheduled_at", to)
    .order("scheduled_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const projectIds = [...new Set((appointments ?? []).map((a) => a.project_id))];
  const { data: projects } = await ctx.supabase
    .from("projects")
    .select("id, status, setup_unlocked, source_url")
    .in("id", projectIds.length ? projectIds : ["00000000-0000-0000-0000-000000000000"]);

  const projectMap = new Map((projects ?? []).map((p) => [p.id, p]));

  const rows = (appointments ?? []).map((a) => ({
    ...a,
    project: projectMap.get(a.project_id) ?? null,
    previewUrl: canonicalPreviewPath(a.project_id),
  }));

  return NextResponse.json({ appointments: rows, from, to });
}
