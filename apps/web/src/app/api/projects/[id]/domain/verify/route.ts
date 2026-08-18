import { NextResponse } from "next/server";
import { requireProjectOwner } from "@/lib/projects/access";
import { isSetupUnlocked } from "@/lib/projects/status";
import { verifyProjectDomain } from "@/lib/domains/service";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  if (!isSetupUnlocked(ctx.project.status, ctx.project.setup_unlocked)) {
    return NextResponse.json(
      { error: "Connect the domain after Tablr verifies the $250 payment." },
      { status: 403 },
    );
  }
  try {
    const result = await verifyProjectDomain(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Verification failed" },
      { status: 400 },
    );
  }
}
