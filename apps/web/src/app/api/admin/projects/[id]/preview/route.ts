import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";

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
  const action = String(body.action || "");
  if (action !== "archive" && action !== "restore") {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, preview_status")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if (action === "archive") {
    const { error } = await admin
      .from("projects")
      .update({
        preview_status: "archived",
        preview_archived_at: new Date().toISOString(),
        preview_archived_by: ctx.user.id,
      })
      .eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, previewStatus: "archived" });
  }

  const { error } = await admin
    .from("projects")
    .update({
      preview_status: "active",
      preview_archived_at: null,
      preview_archived_by: null,
    })
    .eq("id", id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, previewStatus: "active" });
}
