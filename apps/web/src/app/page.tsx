import Link from "next/link";
import {
  BETA_CUSTOMER_LIMIT,
  INITIAL_BUILD_LABEL,
  INITIAL_BUILD_ORIGINAL_LABEL,
  ORDER_PLATFORM_FEE_BPS,
  SECURITY_PLAN_LABEL,
} from "@/lib/pricing";

export default function HomePage() {
  const orderFeePct = ORDER_PLATFORM_FEE_BPS / 100;

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
      <header className="flex items-center justify-between gap-4">
        <div>
          <p className="font-[family-name:var(--font-display)] text-3xl tracking-tight">
            Tablr
          </p>
          <p className="mt-1 text-sm text-muted">
            Modernize your site and keep it secure
          </p>
        </div>
        <nav className="flex items-center gap-3 text-sm">
          <Link
            href="/login"
            className="rounded-full border border-line px-4 py-2 hover:border-accent"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-full bg-accent px-4 py-2 font-medium text-[#1a1208]"
          >
            Get started
          </Link>
        </nav>
      </header>

      <section className="mt-24 max-w-2xl">
        <h1 className="font-[family-name:var(--font-display)] text-5xl leading-tight tracking-tight md:text-6xl">
          Modernize your restaurant site. Keep the brand.
        </h1>
        <p className="mt-6 text-lg text-muted">
          Modernize your site within minutes.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Link
            href="/signup"
            className="rounded-full bg-accent px-6 py-3 font-medium text-[#1a1208]"
          >
            Get started
          </Link>
          <Link
            href="/login"
            className="rounded-full border border-line px-6 py-3 hover:border-accent"
          >
            I already have an account
          </Link>
        </div>
      </section>

      <section className="mt-20 grid gap-4 border-t border-line pt-10 md:grid-cols-3">
        <div className="rounded-2xl border border-line bg-panel/60 p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            New site
          </p>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-[family-name:var(--font-display)]">
            <span className="text-2xl text-muted line-through decoration-muted/80">
              {INITIAL_BUILD_ORIGINAL_LABEL}
            </span>
            <span className="text-3xl">{INITIAL_BUILD_LABEL}</span>
          </p>
          <p className="mt-2 text-sm text-muted">
            One-time build. Your menu, your brand, mobile-first — live in
            minutes, not months.
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-panel/60 p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            Online orders
          </p>
          <p className="mt-3 font-[family-name:var(--font-display)] text-3xl">
            100%
          </p>
          <p className="mt-2 text-sm text-muted">
            First {BETA_CUSTOMER_LIMIT} beta restaurants keep 100% of every
            online order — forever. After that, you keep {100 - orderFeePct}%.
            Payments land in your own Stripe account.
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-panel/60 p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            Stay protected
          </p>
          <p className="mt-3 font-[family-name:var(--font-display)] text-3xl">
            {SECURITY_PLAN_LABEL}
          </p>
          <p className="mt-2 text-sm text-muted">
            Optional monitoring, patching, and uptime alerts so the site keeps
            running after launch.
          </p>
        </div>
      </section>
    </main>
  );
}
