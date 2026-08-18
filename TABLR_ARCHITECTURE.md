# TABLR MVP — MASTER IMPLEMENTATION ARCHITECTURE

> **Source of truth.** All implementation work must align with this document. Execute in phases — do not build ahead.

## Mission

Tablr is an autonomous restaurant website modernization platform.

Its purpose is to transform outdated restaurant websites into modern, mobile-first websites with minimal human effort while creating recurring value through payments, security, and restaurant operations.

---

# Phase 1 — Autonomous Website Engine (Already Built)

## Current Status

The autonomous engine already exists.

Do **NOT** rebuild it.

The next step is polishing it.

## Responsibilities

**Input:** Existing restaurant URL

The engine analyzes:

- Restaurant name
- Logo
- Brand colors
- Typography
- Images
- Menu
- Prices
- Address
- Phone number
- Hours
- Social media
- Existing pages
- Brand personality

## AI Understanding Layer

Determine restaurant type (Mexican, Coffee Shop, BBQ, Pizza, Fine Dining, Bakery, etc.).

Determine tone, branding, design language, and customer experience.

## Output

Generate a modern, mobile-first, responsive, restaurant-specific, fast-loading, SEO-ready website.

## Phase 1 Status

**Complete:** Restaurant-only engine, 4-page generation (Home, Menu, About, Contact), Firecrawl/Jina fallback extraction, contact + menu parsing, Grand Rapids test matrix.

Run the test matrix:

```bash
npm run test:restaurants
```

---

# Phase 2 — Website Generation

Generate dynamically.

**Required pages:**

- **Home** — Hero, CTA, featured menu, restaurant identity, brand messaging
- **Menu** — Dynamic categories, long menus, clean pricing, organized layout
- **About** — AI-generated story, mission, experience
- **Contact** — Address, phone, email, hours, map (contact accuracy is a top polish priority)

---

# Phase 3 — Sous

Sous is NOT a chatbot. Sous is the restaurant's digital host.

After website generation, Sous asks: *"Would you like anything changed?"*

Supports revisions to colors, images, text, sections, and layout. Suggests better wording, images, and layouts.

**Future:** Restaurant notifications (customer nearby, prepare order, arrival estimation).

---

# Phase 4 — Customer Workflow

```
Restaurant enters URL
  → Autonomous engine analyzes
  → Website generated
  → Preview shown
  → Sous handles revisions
  → Restaurant approves
  → Dynamic pricing generated (**$199** default; band $200–500)
  → First 5 sales → platform Stripe test Payment Link
  → Stripe payment
```

---

# Phase 5 — Repository Automation

After payment: automatically create repository, upload generated project, prepare deployment.

Customer creates GitHub account and provides GitHub email. Repository ownership transferred/shared automatically.

---

# Phase 6 — Deployment

Customer connects domain provider and deployment provider. Secure API credentials entered through encrypted onboarding.

Tablr automatically configures deployment, updates DNS, and publishes website.

---

# Phase 7 — Security Platform

Optional $250/month: Cloudflare (DNS, DDoS, WAF), GitHub security (Dependabot, CodeQL, secret scanning), UptimeRobot monitoring, automatic security engine.

---

# Phase 8 — Restaurant Commerce Layer

Stripe Connect: restaurant 90% / Tablr 10% split. Dynamic menu, prices, categories, products — nothing hardcoded.

---

# Phase 9 — Restaurant Dashboard

Revenue, analytics, operations. Future: profit estimation from food costs, labor, and expenses.

---

# Phase 10 — Backend

Supabase: users, restaurants, websites, orders, payments, analytics, security, deployments. Storage for images and generated assets. Auth via Google and GitHub.

---

# Phase 11 — APIs

Stripe, GitHub, Supabase, Cloudflare, UptimeRobot, deployment platforms (Vercel, Netlify, Cloudflare Pages), domain providers.

---

# Phase 12 — Security

Encrypted API storage, secure credential vault, audit logging, role permissions, webhook verification, rate limiting, input validation, monitoring.

---

# Phase 13 — Admin Command Center (Future)

Not required before launch. Eventually expands into LeeTech Command Center.

---

# Testing Phase

Before launch, test against Mexican restaurant, coffee shop, pizza shop, bakery, fine dining, outdated websites, large/small menus, and missing contact information.

Before launch, run the Grand Rapids test matrix:

```bash
npm run test:restaurants                              # all 10 restaurants
node scripts/run-test-matrix.js donkey-taqueria       # single restaurant
```

Test cases: `config/test-restaurants.json` (Mexican, coffee, pizza/brewery, BBQ, farm-to-table, bakery, café).

Verify: branding preserved, mobile responsiveness, menu accuracy, contact accuracy, design quality, performance.

---

# MVP Success Criteria

- Website URL entered
- Autonomous engine analyzes
- Modern website generated
- Mobile responsive
- Branding preserved
- Menu migrated
- Contact information accurate
- Sous handles revisions
- Payment completed
- Repository created
- GitHub linked
- Domain connected
- Deployment automated
- Optional security subscription enabled
- Restaurant dashboard active

---

# Future LeeTech Roadmap (Outside MVP)

Once Tablr is stable: acquire independent restaurants in Grand Rapids and Wyoming, Michigan; fund Fixora; scale Fixora locally; expand LeeTech ecosystem; build unified LeeTech Command Center; evaluate LeeTech financial/payment infrastructure at scale.

---

## Final Philosophy

**Tablr isn't just an AI website generator.**

It's an autonomous platform that modernizes restaurant websites, streamlines deployment, supports ongoing operations, provides recurring value through commerce and security, and serves as the first revenue-generating product in the broader LeeTech ecosystem.
