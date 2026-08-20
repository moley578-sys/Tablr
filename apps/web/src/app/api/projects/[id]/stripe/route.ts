import { NextResponse } from "next/server";
import { requireProjectOwner, connectionsUnlockedForProject } from "@/lib/projects/access";
import { latestJobId, syncLatestProjectDist } from "@/lib/github/repository";
import {
  applyRestaurantCheckoutToJob,
  getStripePublicStatus,
  saveRestaurantStripeKey,
} from "@/lib/stripe/restaurant";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  const status = await getStripePublicStatus(ctx.user.id);
  return NextResponse.json(status);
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

  const unlocked = await connectionsUnlockedForProject(id);
  if (!unlocked) {
    return NextResponse.json(
      {
        error:
          "Connect Stripe after your meeting is confirmed or setup is unlocked.",
      },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const secretKey = String(body.secretKey || body.secret_key || "");
  const paymentLink = String(body.paymentLink || body.payment_link || "");

  try {
    const saved = await saveRestaurantStripeKey({
      ownerId: ctx.user.id,
      projectId: id,
      secretKey,
      paymentLink,
    });
    const jobId = await latestJobId(id);
    try {
      await applyRestaurantCheckoutToJob(id, ctx.user.id, jobId);
    } catch {
      // Key is saved even if the preview cannot be patched yet.
    }
    try {
      await syncLatestProjectDist(id);
    } catch {
      // Key is saved even if GitHub is not configured yet.
    }
    return NextResponse.json({ ok: true, ...saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save Stripe key" },
      { status: 400 },
    );
  }
}
