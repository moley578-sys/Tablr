/** Project lifecycle statuses for the beta workflow. */
import { isBetaActive } from "@/lib/beta/config";

export const PROJECT_STATUS = {
  DRAFT: "draft",
  GENERATING: "generating",
  /** Preview ready — alias `preview` kept for legacy rows */
  GENERATED: "generated",
  PREVIEW: "preview",
  CUSTOMER_REVIEW: "customer_review",
  APPOINTMENT_SCHEDULED: "appointment_scheduled",
  ADMIN_REVIEW: "admin_review",
  APPROVED: "approved",
  PAYMENT_PENDING: "payment_pending",
  /** Legacy alias */
  AWAITING_PAYMENT: "awaiting_payment",
  PAYMENT_VERIFIED: "payment_verified",
  /** Legacy alias */
  PAID: "paid",
  SETUP: "setup",
  LIVE: "live",
  /** Legacy alias */
  DEPLOYED: "deployed",
  CHANGES_REQUESTED: "changes_requested",
  REJECTED: "rejected",
  ARCHIVED: "archived",
} as const;

export type ProjectStatus =
  (typeof PROJECT_STATUS)[keyof typeof PROJECT_STATUS];

/** Statuses where the generated preview iframe should be shown. */
export const PREVIEW_READY_STATUSES: ProjectStatus[] = [
  PROJECT_STATUS.GENERATED,
  PROJECT_STATUS.PREVIEW,
  PROJECT_STATUS.CUSTOMER_REVIEW,
  PROJECT_STATUS.APPOINTMENT_SCHEDULED,
  PROJECT_STATUS.ADMIN_REVIEW,
  PROJECT_STATUS.APPROVED,
  PROJECT_STATUS.PAYMENT_PENDING,
  PROJECT_STATUS.AWAITING_PAYMENT,
  PROJECT_STATUS.PAYMENT_VERIFIED,
  PROJECT_STATUS.PAID,
  PROJECT_STATUS.SETUP,
  PROJECT_STATUS.LIVE,
  PROJECT_STATUS.DEPLOYED,
  PROJECT_STATUS.CHANGES_REQUESTED,
];

/** Customer can request launch / schedule from these statuses. */
export const CAN_REQUEST_LAUNCH: ProjectStatus[] = [
  PROJECT_STATUS.GENERATED,
  PROJECT_STATUS.PREVIEW,
  PROJECT_STATUS.CUSTOMER_REVIEW,
];

/** Customer can book appointment from these statuses. */
export const CAN_BOOK_APPOINTMENT: ProjectStatus[] = [
  PROJECT_STATUS.GENERATED,
  PROJECT_STATUS.PREVIEW,
  PROJECT_STATUS.CUSTOMER_REVIEW,
];

/** Admin must approve before cash payment step unlocks. */
export const AWAITING_ADMIN_REVIEW: ProjectStatus[] = [
  PROJECT_STATUS.APPOINTMENT_SCHEDULED,
  PROJECT_STATUS.ADMIN_REVIEW,
];

/** Customer may initiate cash payment only after admin approval. */
export const CAN_INITIATE_PAYMENT: ProjectStatus[] = [PROJECT_STATUS.APPROVED];

/** Setup unlocks only after verified payment (server-enforced). */
export const SETUP_UNLOCKED_STATUSES: ProjectStatus[] = [
  PROJECT_STATUS.PAYMENT_VERIFIED,
  PROJECT_STATUS.PAID,
  PROJECT_STATUS.SETUP,
  PROJECT_STATUS.LIVE,
  PROJECT_STATUS.DEPLOYED,
];

export function isPreviewReady(status: string): boolean {
  return PREVIEW_READY_STATUSES.includes(status as ProjectStatus);
}

export function isSetupUnlocked(
  status: string,
  setupUnlockedFlag?: boolean,
): boolean {
  if (setupUnlockedFlag === true) return true;
  if (SETUP_UNLOCKED_STATUSES.includes(status as ProjectStatus)) return true;
  if (
    isBetaActive() &&
    (status === PROJECT_STATUS.APPROVED ||
      status === PROJECT_STATUS.PAYMENT_PENDING ||
      status === PROJECT_STATUS.AWAITING_PAYMENT)
  ) {
    return true;
  }
  return false;
}

export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    draft: "Draft",
    generating: "Building",
    generated: "Preview ready",
    preview: "Preview ready",
    customer_review: "Customer review",
    appointment_scheduled: "Appointment scheduled",
    admin_review: "Admin review",
    approved: "Preview approved",
    payment_pending: "Payment pending",
    awaiting_payment: "Payment pending",
    payment_verified: "Payment verified",
    paid: "Paid",
    setup: "Setup",
    live: "Live",
    deployed: "Live",
    changes_requested: "Changes requested",
    rejected: "Rejected",
    archived: "Archived",
  };
  return labels[status] || status;
}
