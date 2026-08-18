import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const { serveProjectPreview } = await import("@/lib/previews/serve");
    return await serveProjectPreview({ projectId: id });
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
