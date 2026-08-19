import { NextResponse } from "next/server";
import { requireProjectOwner } from "@/lib/projects/access";
import { startProjectBuild } from "@/lib/engine/start-build";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }

  const started = await startProjectBuild({
    projectId: id,
  });
  if ("error" in started) {
    return NextResponse.json({ error: started.error }, { status: started.status });
  }
  return NextResponse.json(started);
}
