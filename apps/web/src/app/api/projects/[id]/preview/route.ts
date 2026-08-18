import { serveProjectPreview } from "@/lib/previews/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return serveProjectPreview({ projectId: id });
}
