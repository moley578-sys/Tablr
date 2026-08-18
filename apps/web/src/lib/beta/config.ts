/** Configurable beta geography — expand by adding cities here. */
export const BETA_TARGET_CITIES = ["Grand Rapids", "Wyoming"] as const;
export const BETA_TARGET_STATE = "MI";
export const BETA_TARGET_REGION_LABEL = "Grand Rapids & Wyoming, Michigan";

/** Default appointment length (minutes). Override via env if needed. */
export const APPOINTMENT_DURATION_MINUTES = Number(
  process.env.APPOINTMENT_DURATION_MINUTES || 30,
);

/** How many future days customers can book (next N days). */
export const APPOINTMENT_BOOKING_DAYS = 3;

/** Earliest bookable hour (24h, local). Slots start after this time. */
export const APPOINTMENT_EARLIEST_HOUR = 13; // 1:00 PM

/** Latest bookable hour start (24h, local). Last slot begins at this hour. */
export const APPOINTMENT_LATEST_HOUR = 17; // 5:00 PM last slot start

/** IANA timezone for Grand Rapids / Wyoming, MI. */
export const BETA_TIMEZONE = "America/Detroit";

/**
 * Grand Rapids / Wyoming beta is on by default.
 * Turn it off with TABLR_BETA=0 (or false/off) to restore the $250 cash
 * payment step after you approve a site.
 */
export function isBetaActive(): boolean {
  const raw = (
    process.env.TABLR_BETA ||
    process.env.NEXT_PUBLIC_TABLR_BETA ||
    "1"
  )
    .trim()
    .toLowerCase();
  return !["0", "false", "off", "no"].includes(raw);
}

/** During beta, approving a site means the build fee is already settled. */
export function betaApprovalCountsAsPaid(): boolean {
  return isBetaActive();
}
