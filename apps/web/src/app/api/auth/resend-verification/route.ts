import { NextResponse } from "next/server";

/** Signup confirmation is disabled while accounts are operator-only. */
export async function POST() {
  return NextResponse.json(
    { error: "New accounts are disabled." },
    { status: 403 },
  );
}
