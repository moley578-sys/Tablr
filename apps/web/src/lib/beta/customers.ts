import { BETA_CUSTOMER_LIMIT, qualifiesForBetaPromo } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/admin";

/** Count beta customers whose cash payment has been verified by admin. */
export async function countVerifiedBetaCustomers(): Promise<number> {
  const admin = createAdminClient();
  const { count, error } = await admin
    .from("build_purchases")
    .select("*", { count: "exact", head: true })
    .eq("status", "paid")
    .eq("beta_customer", true)
    .not("payment_verified_at", "is", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Assign the next beta slot (1–5) when verifying payment. Returns null if full. */
export async function nextBetaCustomerNumber(): Promise<number | null> {
  const verified = await countVerifiedBetaCustomers();
  if (!qualifiesForBetaPromo(verified)) return null;
  return verified + 1;
}

export { BETA_CUSTOMER_LIMIT, qualifiesForBetaPromo };
