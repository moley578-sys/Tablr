import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { isAdminEmail } from "@/lib/auth/admin-email";
import { createAdminClient } from "@/lib/supabase/admin";
import { originFromRequest } from "@/lib/site-url";

function publicEnv() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  return { url, key };
}

/** Passwordless admin login: email a confirmation link; rotate the password so it cannot be used. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || "")
    .trim()
    .toLowerCase();

  if (!isAdminEmail(email)) {
    return NextResponse.json(
      { error: "This sign-in method is only for the Tablr operator account." },
      { status: 403 },
    );
  }

  const { url, key } = publicEnv();
  if (!url || !key) {
    return NextResponse.json({ error: "Auth is not configured." }, { status: 500 });
  }

  try {
    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .maybeSingle();
    if (profile?.id) {
      await admin.auth.admin.updateUserById(profile.id, {
        password: randomBytes(48).toString("hex"),
        email_confirm: true,
      });
    }
  } catch {
    // Link still goes out even if password rotation fails.
  }

  const origin = originFromRequest(req);
  const supabase = createSupabaseClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "implicit",
    },
  });
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/admin")}`,
    },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
