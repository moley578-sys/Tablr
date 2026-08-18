/** Platform operator account — magic link only, never a password. */
const OPERATOR_EMAILS = ["yoboidlee2@gmail.com"];

function extraAdminEmails(): string[] {
  return (process.env.NEXT_PUBLIC_ADMIN_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.includes("@"));
}

/**
 * True only for the finished operator address.
 * A partial type-in like "yoboidlee" must not match — that is not the account.
 */
export function isAdminEmail(email?: string | null): boolean {
  const value = String(email || "").trim().toLowerCase();
  if (!value.includes("@")) return false;
  return OPERATOR_EMAILS.includes(value) || extraAdminEmails().includes(value);
}
