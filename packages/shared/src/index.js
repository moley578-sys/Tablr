/**
 * Tablr commercial model (Phase A constants — not live checkout wiring yet).
 *
 * - Initial site build: $199 (within MVP $200–500 band; fair for full modernize)
 * - First 5 paid builds: platform Stripe test Payment Link
 * - Ongoing food orders (Phase 8): restaurant 90% / Tablr 10% via Connect
 * - Optional security plan: $250/mo (Phase 7)
 */

const INITIAL_BUILD_CENTS = 25000;
const INITIAL_BUILD_LABEL = '$250';
const INITIAL_BUILD_PRICE_BAND = { minCents: 25000, maxCents: 50000 };

/** Verified beta customers eligible for 0% transaction fee. */
const BETA_CUSTOMER_LIMIT = 5;

/** @deprecated use BETA_CUSTOMER_LIMIT */
const PLATFORM_TEST_SALE_CAP = BETA_CUSTOMER_LIMIT;

/** Platform fee on restaurant cart / order volume (Stripe Connect application fee). */
const ORDER_PLATFORM_FEE_BPS = 1000; // 10%

const SECURITY_PLAN_CENTS_PER_MONTH = 25000;

function qualifiesForBetaPromo(verifiedBetaCount) {
  const n = Number(verifiedBetaCount);
  return Number.isFinite(n) && n >= 0 && n < BETA_CUSTOMER_LIMIT;
}

function isPlatformTestSale(saleNumber) {
  const n = Number(saleNumber);
  return Number.isFinite(n) && n >= 1 && n <= BETA_CUSTOMER_LIMIT;
}

function orderPlatformFeeCents(orderTotalCents, zeroFee = false) {
  if (zeroFee) return 0;
  const total = Math.max(0, Math.round(Number(orderTotalCents) || 0));
  return Math.round((total * ORDER_PLATFORM_FEE_BPS) / 10000);
}

module.exports = {
  INITIAL_BUILD_CENTS,
  INITIAL_BUILD_LABEL,
  INITIAL_BUILD_PRICE_BAND,
  BETA_CUSTOMER_LIMIT,
  PLATFORM_TEST_SALE_CAP,
  ORDER_PLATFORM_FEE_BPS,
  SECURITY_PLAN_CENTS_PER_MONTH,
  qualifiesForBetaPromo,
  isPlatformTestSale,
  orderPlatformFeeCents,
};
