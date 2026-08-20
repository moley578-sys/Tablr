import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { startProjectBuild } from "@/lib/engine/start-build";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const started = await startProjectBuild({
    projectId: id,
    force: true,
  });
  if ("error" in started) {
    return NextResponse.json({ error: started.error }, { status: started.status });
  }
  return NextResponse.json(started);
}
