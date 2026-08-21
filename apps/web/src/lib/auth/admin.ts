import { createClient } from "@/lib/supabase/server";
import { isAdminEmail } from "@/lib/auth/admin-email";

export { isAdminEmail } from "@/lib/auth/admin-email";

export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function requireUser() {
  const { supabase, user } = await getCurrentUser();
  if (!user) return null;
  return { supabase, user };
}

/**
 * Platform admin requires both the DB flag and the operator email allowlist
 * so a demoted or spoofed profile cannot retain access.
 */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("is_platform_admin, email")
    .eq("id", userId)
    .maybeSingle();
  if (!data?.is_platform_admin) return false;
  return isAdminEmail(data.email);
}

export async function requireAdmin() {
  const ctx = await requireUser();
  if (!ctx) return null;
  const admin = await isPlatformAdmin(ctx.user.id);
  if (!admin) return null;
  return ctx;
}
