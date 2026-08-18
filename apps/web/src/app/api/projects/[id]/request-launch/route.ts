import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/admin";
import { CAN_REQUEST_LAUNCH, PROJECT_STATUS } from "@/lib/projects/status";
import { notifyProjectOwner } from "@/lib/notifications";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { supabase, user } = ctx;

  const { data: project } = await supabase
    .from("projects")
    .select("id, owner_id, status, restaurant_name")
    .eq("id", id)
    .maybeSingle();

  if (!project || project.owner_id !== user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  if (!CAN_REQUEST_LAUNCH.includes(project.status)) {
    return NextResponse.json(
      { error: "Preview must be ready before requesting launch" },
      { status: 400 },
    );
  }

  await supabase
    .from("projects")
    .update({ status: PROJECT_STATUS.CUSTOMER_REVIEW })
    .eq("id", id);

  return NextResponse.json({ ok: true, next: "schedule" });
}
