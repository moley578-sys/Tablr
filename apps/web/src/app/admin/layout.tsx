import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isPlatformAdmin(user.id))) redirect("/dashboard");

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-panel/40">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <p className="font-[family-name:var(--font-display)] text-2xl">
              Tablr
            </p>
            <p className="text-xs uppercase tracking-[0.18em] text-muted">
              Command center
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-2 text-sm">
            <Link
              href="/admin"
              className="rounded-full border border-line px-4 py-2 hover:border-accent"
            >
              Restaurants
            </Link>
            <Link
              href="/admin/calendar"
              className="rounded-full border border-line px-4 py-2 hover:border-accent"
            >
              Calendar
            </Link>
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="rounded-full border border-line px-4 py-2 hover:border-accent"
              >
                Sign out
              </button>
            </form>
          </nav>
        </div>
      </header>
      {children}
    </div>
  );
}
