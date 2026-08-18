# Tablr

Autonomous restaurant website modernization platform.

This monorepo is the **single product repo**. The website engine is already built — do not rebuild it; polish and wire it.

## Layout

| Path | Role |
|------|------|
| `apps/engine` | Existing autonomous generator (junction → `Web-design-main`) |
| `apps/web` | Next.js product UI — auth, dashboard, onboarding shell |
| `packages/shared` | Pricing + commercial constants |
| `supabase/migrations` | Schema, RLS, Storage bucket |
| `TABLR_ARCHITECTURE.md` | MVP master blueprint (source of truth) |

## Commercial model (locked for MVP)

- **Initial site build:** **$249** one-time
- **First 5 paid builds:** platform Stripe **test** Payment Link
- **Ongoing orders:** restaurant **90%** / Tablr **10%** (Stripe Connect)
- **Optional security:** $250/mo
- Users bring **GitHub + Stripe** (minimum) and their own AI keys; AI guides onboarding

## Auth & access

Sign-in is **email + password**. New accounts confirm with a verification
code, and owners can reset forgotten passwords.

Roles are per restaurant (`team_members.role`):

| Role | Sees |
|------|------|
| Owner | Everything — orders, revenue, payouts, billing, team, site, security |
| Manager | Orders, analytics, and the site. No billing or team changes |
| Staff | Order queue only — never revenue or billing |

Owners create a **one-time invite link** with the chosen role baked in. They
copy it and send it however they like. The coworker signs up with email and
password, then the link is spent. Owners can revoke unused links and remove
members.

## Phase A (this milestone)

1. Monorepo named `tablr`
2. Supabase schema + RLS (`profiles`, `projects`, `jobs`, `artifacts`, `brand_bibles`, `owner_connections`, `build_purchases`)
3. Storage bucket `site-artifacts`
4. Next.js auth shell (email + password, verification codes, one-time team invites)
5. Dashboard + onboarding placeholders

### Apply the database migration

The Supabase SQL editor executes SQL, not file paths. Open the file, copy **all** of its contents, paste into the editor, and Run:

1. `supabase/migrations/20260817000000_phase_a_core.sql` — tables, RLS, triggers
2. `supabase/migrations/20260817000100_phase_a_storage.sql` — `site-artifacts` bucket + policies
3. `supabase/migrations/20260817000200_roles_team_orders.sql` — roles, team invites, orders
4. `supabase/migrations/20260817000300_promote_admin.sql` — set your admin account
5. `supabase/migrations/20260817000400_one_time_invites.sql` — one-time invite links

Both are idempotent (safe to re-run). If step 2 fails with `must be owner of table objects`, create the bucket in Dashboard → Storage instead (name `site-artifacts`, not public).

Enable the **Email** provider in Supabase Auth. Confirm email with a 6-digit
OTP (not magic links) under Authentication → Email. Set redirect URL to:

`http://localhost:3000/auth/callback`

### Env

Copy values into `apps/web/.env.local` (see root `.env.example`). Engine secrets stay in `apps/engine/.env` / `Web-design-main/.env`.

Required for the web app:

- `NEXT_PUBLIC_SUPABASE_URL` (or `SUPABASE_URL`)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`)
- `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) — server only

### Run

```bash
npm install
npm run dev
```

Open http://localhost:3000

### Engine

```bash
cd apps/engine   # or Web-design-main
npm run generate
```

## Phase map (from architecture)

| Phase | Focus | Status |
|-------|--------|--------|
| 1–2 | Engine + generation | Built — polish only |
| A | Monorepo + Supabase + auth shell | **In progress** |
| B | AI onboarding (GitHub, Stripe, keys) | Next |
| C | Queue jobs → worker runs engine → Storage | Later |
| 3 | Sous revisions | Later |
| 4–6 | Pricing, repo automation, deploy | Later |
| 7–9 | Security plan, commerce, dashboard | Later |

## Philosophy

Tablr is not just an AI website generator. It modernizes sites, automates delivery, and creates recurring value through commerce and security — the first revenue product in the LeeTech ecosystem.
