import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; path?: string[] }> },
) {
  try {
    const { id, path: segments } = await params;
    const { serveProjectPreview } = await import("@/lib/previews/serve");
    return await serveProjectPreview({ projectId: id, segments });
  } catch (error) {
    return NextResponse.json(
      {
        error: "preview_route_failed",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
