import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { originFromRequest } from "@/lib/site-url";

/** Resend signup confirmation email (link-based — matches default Supabase template). */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }

  const origin = originFromRequest(req);
  const emailRedirectTo = `${origin}/auth/confirm`;

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo },
  });

  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("rate") || msg.includes("seconds")) {
      return NextResponse.json(
        { error: "Please wait a minute before requesting another email." },
        { status: 429 },
      );
    }
    if (msg.includes("already confirmed") || msg.includes("already verified")) {
      return NextResponse.json(
        { error: "This email is already verified. Try signing in." },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
