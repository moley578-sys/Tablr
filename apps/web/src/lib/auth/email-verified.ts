type AuthUser = {
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
};

export function isEmailVerified(user?: AuthUser | null): boolean {
  if (!user) return false;
  return Boolean(user.email_confirmed_at || user.confirmed_at);
}
