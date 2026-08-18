import { NextResponse } from "next/server";
import { requireProjectOwner } from "@/lib/projects/access";
import { isSetupUnlocked } from "@/lib/projects/status";
import {
  getCurrentDomain,
  isDomainParseError,
  saveProjectDomain,
  toPublic,
} from "@/lib/domains/service";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  const row = await getCurrentDomain(id);
  return NextResponse.json(toPublic(row));
}

export async function POST(
  req: Request,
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

  const body = await req.json().catch(() => ({}));
  try {
    const saved = await saveProjectDomain({
      projectId: id,
      ownerId: ctx.user.id,
      input: String(body.domain || ""),
      dnsProvider: body.dnsProvider ? String(body.dnsProvider) : undefined,
    });
    return NextResponse.json({ ok: true, ...saved });
  } catch (err) {
    const status = isDomainParseError(err) ? 400 : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save domain" },
      { status },
    );
  }
}
