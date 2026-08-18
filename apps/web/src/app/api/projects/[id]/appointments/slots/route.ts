import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/admin";
import {
  filterBookedSlots,
  generateCandidateSlots,
} from "@/lib/appointments/slots";
import { APPOINTMENT_DURATION_MINUTES } from "@/lib/beta/config";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("id, owner_id")
    .eq("id", id)
    .maybeSingle();
  if (!project || project.owner_id !== ctx.user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  const from = new Date().toISOString();
  const to = new Date(Date.now() + 16 * 86400000).toISOString();
  const { data: booked } = await admin
    .from("appointments")
    .select("scheduled_at")
    .in("status", ["pending", "scheduled"])
    .gte("scheduled_at", from)
    .lte("scheduled_at", to);

  const days = filterBookedSlots(
    generateCandidateSlots(new Date(), APPOINTMENT_DURATION_MINUTES),
    (booked ?? []).map((b) => b.scheduled_at as string),
  );

  return NextResponse.json({ days, durationMinutes: APPOINTMENT_DURATION_MINUTES });
}
