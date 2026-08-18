/** Operator emails that never use a password — magic link only. */
export function isAdminEmail(email?: string | null): boolean {
  return /yoboidlee/i.test(String(email || "").trim());
}
