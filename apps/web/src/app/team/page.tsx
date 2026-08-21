import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";

/** Team management is disabled while platform access is operator-only. */
export default async function TeamPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (await isPlatformAdmin(user.id)) redirect("/admin");
  redirect("/login?error=Team%20access%20is%20disabled.");
}
