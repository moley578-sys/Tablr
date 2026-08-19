# Tablr — Phase 1 Engine

Autonomous restaurant website modernization engine. See [`../TABLR_ARCHITECTURE.md`](../TABLR_ARCHITECTURE.md) for the full product roadmap.

**Phase 1 scope:** Analyze an existing restaurant URL and generate a modern, mobile-first site. Do not rebuild the engine — polish it.

## What It Does

Given a restaurant URL, the engine extracts:

- Restaurant name, logo, brand colors, typography, images
- Menu, prices, address, phone, hours, social links
- Brand personality and restaurant type (Mexican, coffee shop, pizza, bakery, fine dining, etc.)

It generates **Home**, **Menu**, **About**, and **Contact** pages.

## Pipeline Stages

1. **Brand Bible Extraction** — `scripts/extract_brand.py`
2. **Competitor Matrix** — `scripts/analyze_competitors.js`
3. **Production Build** — `scripts/generate.js`
4. **Visual Polish** — `scripts/polish.js`
5. **Critique Loop** — `scripts/critique.js`
6. **Delivery** — ZIP bundle via server

## Getting Started

This folder is the generator only — not the Tablr product app.

```bash
npm install
npm start            # Control center at http://localhost:8000
```

Paste a restaurant URL in the control center, or run the same extract + generate path Tablr uses:

```bash
npm run site -- https://www.mittenbrewing.com
```

Then open `http://localhost:8000/dist/index.html` (or the job URL printed in the terminal). Cart checkout stays on the contact form unless Tablr passes `TABLR_CHECKOUT_URL`.

### CLI stages

```bash
npm run extract -- https://restaurant-site.com
npm run analyze -- https://restaurant-site.com
npm run build
npm run polish
npm run critique
```

## Environment Variables

```bash
GEMINI_API_KEY=          # Restaurant intake & niche classification
TAVILY_API_KEY=          # Research / content extraction
FIRECRAWL_API_KEY=       # Fallback scraping
```

## Configuration

Restaurant design system: [`config/niches.json`](config/niches.json)

Override copy via env vars: `BUSINESS_NAME`, `USP`, `CONTACT_EMAIL`, `FORMSPREE_HASH`.

## Not in Phase 1

The following are defined in the architecture but not built yet:

- **Sous** (Phase 3) — revision host
- **Stripe payment** (Phase 4)
- **GitHub repo automation** (Phase 5)
- **Deployment & DNS** (Phase 6)
- **Security platform** (Phase 7)
- **Commerce & dashboard** (Phases 8–9)
- **Supabase backend** (Phase 10)
