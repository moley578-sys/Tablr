import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { statusLabel } from "@/lib/projects/status";

export async function GET() {
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { data: projects, error } = await ctx.supabase
    .from("projects")
    .select(
      "id, restaurant_name, source_url, status, owner_id, setup_unlocked, beta_customer_number, beta_zero_fee, created_at, updated_at",
    )
    .order("updated_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const ownerIds = [...new Set((projects ?? []).map((p) => p.owner_id))];
  const { data: profiles } = await ctx.supabase
    .from("profiles")
    .select("id, email, display_name")
    .in("id", ownerIds.length ? ownerIds : ["00000000-0000-0000-0000-000000000000"]);

  const profileMap = new Map((profiles ?? []).map((p) => [p.id, p]));

  const rows = (projects ?? []).map((p) => ({
    ...p,
    statusLabel: statusLabel(p.status),
    customer: profileMap.get(p.owner_id) ?? null,
  }));

  return NextResponse.json({ projects: rows });
}
