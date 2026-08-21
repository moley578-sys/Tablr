/** Sole platform operator — magic link only, never a password. */
const OPERATOR_EMAIL = "yoboidlee2@gmail.com";

/**
 * True only for the finished operator address.
 * A partial type-in like "yoboidlee" must not match — that is not the account.
 * Extra env allowlists are intentionally ignored while access is locked down.
 */
export function isAdminEmail(email?: string | null): boolean {
  const value = String(email || "").trim().toLowerCase();
  if (!value.includes("@")) return false;
  return value === OPERATOR_EMAIL;
}

export function operatorEmail(): string {
  return OPERATOR_EMAIL;
}
