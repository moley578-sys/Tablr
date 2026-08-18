/**
 * Tablr commercial model — Grand Rapids / Wyoming beta.
 *
 * - Initial site build: $250 one-time (cash during beta)
 * - First 5 verified beta customers: 0% Tablr transaction fee
 * - Food orders: restaurant 90% / Tablr 10% via Stripe Connect (future)
 * - Optional security plan: $250/mo
 */

export const INITIAL_BUILD_CENTS = 25000;
export const INITIAL_BUILD_LABEL = "$250";
/** Pre-beta list price shown struck through on marketing. */
export const INITIAL_BUILD_ORIGINAL_LABEL = "$1,000";

/** Verified paid beta customers eligible for 0% transaction fee. */
export const BETA_CUSTOMER_LIMIT = 5;

/** @deprecated use BETA_CUSTOMER_LIMIT */
export const PLATFORM_TEST_SALE_CAP = BETA_CUSTOMER_LIMIT;

/** Platform fee on restaurant order volume (Stripe Connect application fee). */
export const ORDER_PLATFORM_FEE_BPS = 1000; // 10%

export const SECURITY_PLAN_CENTS_PER_MONTH = 25000;
export const SECURITY_PLAN_LABEL = "$250/mo";

export function qualifiesForBetaPromo(verifiedBetaCount: number): boolean {
  return (
    Number.isFinite(verifiedBetaCount) &&
    verifiedBetaCount >= 0 &&
    verifiedBetaCount < BETA_CUSTOMER_LIMIT
  );
}

/** @deprecated use qualifiesForBetaPromo */
export function isPlatformTestSale(saleNumber: number): boolean {
  return (
    Number.isFinite(saleNumber) &&
    saleNumber >= 1 &&
    saleNumber <= BETA_CUSTOMER_LIMIT
  );
}

export function orderPlatformFeeCents(
  orderTotalCents: number,
  zeroFee = false,
): number {
  if (zeroFee) return 0;
  const total = Math.max(0, Math.round(Number(orderTotalCents) || 0));
  return Math.round((total * ORDER_PLATFORM_FEE_BPS) / 10000);
}

export function formatCents(cents: number): string {
  const value = (Math.round(Number(cents) || 0) / 100).toFixed(2);
  return `$${value}`;
}
