import { NextResponse } from "next/server";
import { createPendingCheckout } from "@/lib/orders/fulfill";

function cors(res: NextResponse) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type");
  return res;
}

export async function OPTIONS() {
  return cors(new NextResponse(null, { status: 204 }));
}

export async function GET() {
  return cors(
    NextResponse.json(
      {
        error:
          "Checkout is POST-only. The cart sends items and location; amounts in the URL are ignored.",
      },
      { status: 405 },
    ),
  );
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    const started = await createPendingCheckout({
      projectId: id,
      items: Array.isArray(body.items) ? body.items : [],
      taxMode: body.taxMode,
      taxRate: body.taxRate,
      locationId: body.locationId ? String(body.locationId) : undefined,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      fulfillment: body.fulfillment,
      notes: body.notes,
    });
    return cors(NextResponse.json({ ok: true, url: started.url, token: started.token }));
  } catch (err) {
    return cors(
      NextResponse.json(
        { error: err instanceof Error ? err.message : "Checkout failed" },
        { status: 400 },
      ),
    );
  }
}
