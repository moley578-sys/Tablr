import { NextResponse } from "next/server";
import { requireProjectOwner } from "@/lib/projects/access";
import { isSetupUnlocked } from "@/lib/projects/status";
import { applyProviderDns } from "@/lib/domains/service";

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
  const apiToken = String(body.apiToken || body.token || "");
  if (!apiToken) {
    return NextResponse.json(
      { error: "Paste a DNS API token for automatic setup, or add the records manually." },
      { status: 400 },
    );
  }

  try {
    const result = await applyProviderDns({
      projectId: id,
      ownerId: ctx.user.id,
      providerId: "cloudflare",
      apiToken,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update DNS" },
      { status: 400 },
    );
  }
}
