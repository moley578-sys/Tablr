import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import {
  getCurrentDomain,
  toPublic,
  verifyProjectDomain,
} from "@/lib/domains/service";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const row = await getCurrentDomain(id);
  return NextResponse.json(toPublic(row));
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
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
