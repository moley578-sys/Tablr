export const INITIAL_BUILD_CENTS: number;
export const INITIAL_BUILD_LABEL: string;
export const INITIAL_BUILD_PRICE_BAND: { minCents: number; maxCents: number };
export const PLATFORM_TEST_SALE_CAP: number;
export const ORDER_PLATFORM_FEE_BPS: number;
export const SECURITY_PLAN_CENTS_PER_MONTH: number;
export function isPlatformTestSale(saleNumber: number): boolean;
export function orderPlatformFeeCents(orderTotalCents: number): number;
