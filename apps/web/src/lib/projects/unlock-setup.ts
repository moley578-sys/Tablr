import { buildPriceForProject } from "@/lib/pricing";
import { nextBetaCustomerNumber } from "@/lib/beta/customers";
import { syncProjectDistToGitHub } from "@/lib/github/repository";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { createAdminClient } from "@/lib/supabase/admin";

const ALREADY_UNLOCKED = new Set([
  PROJECT_STATUS.PAYMENT_VERIFIED,
  PROJECT_STATUS.PAID,
  PROJECT_STATUS.SETUP,
  PROJECT_STATUS.LIVE,
  PROJECT_STATUS.DEPLOYED,
]);

export type UnlockResult = {
  unlocked: boolean;
  already: boolean;
  status: string;
  betaCustomerNumber: number | null;
  github: { pushed?: string[]; repoUrl?: string | null; error?: string };
};

/**
 * Mark the one-time build as paid and unlock Stripe / GitHub / domain setup.
 * Used by cash verification after beta, and by Approve during beta.
 */
export async function markBuildPaidAndUnlock(opts: {
  projectId: string;
  ownerId: string;
  verifiedBy: string;
  source: "beta_approval" | "cash_verified";
}): Promise<UnlockResult> {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, owner_id, status, setup_unlocked, beta_customer_number, restaurant_name, source_url")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) throw new Error("Project not found");

  if (project.setup_unlocked && ALREADY_UNLOCKED.has(project.status)) {
    return {
      unlocked: false,
      already: true,
      status: project.status,
      betaCustomerNumber: project.beta_customer_number,
      github: {},
    };
  }

  const { data: purchase } = await admin
    .from("build_purchases")
    .select("id, status")
    .eq("project_id", opts.projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const now = new Date().toISOString();
  const betaNumber =
    project.beta_customer_number || (await nextBetaCustomerNumber());
  const price = buildPriceForProject({
    restaurantName: project.restaurant_name,
    sourceUrl: project.source_url,
  });

  const purchaseFields = {
    status: "paid" as const,
    payment_verified_at: now,
    payment_verified_by: opts.verifiedBy,
    setup_unlocked: true,
    sale_number: betaNumber,
    paid_at: now,
    payment_method: "cash" as const,
    beta_customer: true,
    metadata: { source: opts.source },
  };

  if (purchase?.id) {
    await admin.from("build_purchases").update(purchaseFields).eq("id", purchase.id);
  } else {
    await admin.from("build_purchases").insert({
      owner_id: opts.ownerId,
      project_id: opts.projectId,
      amount_cents: price.cents,
      currency: "usd",
      ...purchaseFields,
    });
  }

  await admin
    .from("projects")
    .update({
      status: PROJECT_STATUS.SETUP,
      setup_unlocked: true,
      beta_customer_number: betaNumber,
      beta_zero_fee: betaNumber !== null,
    })
    .eq("id", opts.projectId);

  const { data: job } = await admin
    .from("jobs")
    .select("id")
    .eq("project_id", opts.projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let github: UnlockResult["github"] = {};
  if (job?.id) {
    try {
      github = await syncProjectDistToGitHub(opts.projectId, job.id);
    } catch (err) {
      github = {
        error: err instanceof Error ? err.message : "GitHub sync failed",
      };
    }
  }

  return {
    unlocked: true,
    already: false,
    status: PROJECT_STATUS.SETUP,
    betaCustomerNumber: betaNumber,
    github,
  };
}

const HEAL_STATUSES = new Set([
  PROJECT_STATUS.APPROVED,
  PROJECT_STATUS.PAYMENT_PENDING,
  PROJECT_STATUS.AWAITING_PAYMENT,
]);

/** Unstick restaurants that were approved during beta before approval counted as paid. */
export async function healBetaApprovedProject(opts: {
  projectId: string;
  ownerId: string;
  actorUserId: string;
}): Promise<UnlockResult | null> {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("status, setup_unlocked")
    .eq("id", opts.projectId)
    .maybeSingle();
  if (!project) return null;
  if (project.setup_unlocked) return null;
  if (!HEAL_STATUSES.has(project.status)) return null;
  return markBuildPaidAndUnlock({
    projectId: opts.projectId,
    ownerId: opts.ownerId,
    verifiedBy: opts.actorUserId,
    source: "beta_approval",
  });
}
