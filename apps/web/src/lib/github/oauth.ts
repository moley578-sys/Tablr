import { createHmac } from "node:crypto";
import { publicOrigin } from "@/lib/site-url";

function stateSecret() {
  return (
    process.env.TABLR_SECRETS_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.GITHUB_OAUTH_CLIENT_SECRET ||
    ""
  );
}

export function githubOAuthConfigured() {
  return Boolean(
    (process.env.GITHUB_OAUTH_CLIENT_ID || "").trim() &&
      (process.env.GITHUB_OAUTH_CLIENT_SECRET || "").trim(),
  );
}

export function signOAuthState(payload: {
  projectId: string;
  ownerId: string;
  ts: number;
}) {
  const json = JSON.stringify(payload);
  const sig = createHmac("sha256", stateSecret()).update(json).digest("hex");
  return `${Buffer.from(json).toString("base64url")}.${sig}`;
}

export function readOAuthState(raw: string): {
  projectId: string;
  ownerId: string;
  ts: number;
} | null {
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const json = Buffer.from(body, "base64url").toString("utf8");
  const expected = createHmac("sha256", stateSecret()).update(json).digest("hex");
  if (expected !== sig) return null;
  const parsed = JSON.parse(json) as {
    projectId?: string;
    ownerId?: string;
    ts?: number;
  };
  if (!parsed.projectId || !parsed.ownerId || !parsed.ts) return null;
  if (Date.now() - parsed.ts > 15 * 60 * 1000) return null;
  return {
    projectId: parsed.projectId,
    ownerId: parsed.ownerId,
    ts: parsed.ts,
  };
}

export function githubAuthorizeUrl(state: string) {
  const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID || "").trim();
  const origin = publicOrigin();
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", `${origin}/api/github/callback`);
  url.searchParams.set("scope", "read:user");
  url.searchParams.set("state", state);
  return url.toString();
}

export async function exchangeGithubCode(code: string): Promise<string> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: (process.env.GITHUB_OAUTH_CLIENT_ID || "").trim(),
      client_secret: (process.env.GITHUB_OAUTH_CLIENT_SECRET || "").trim(),
      code,
    }),
  });
  const body = await res.json();
  if (!body.access_token) {
    throw new Error(body.error_description || "GitHub OAuth failed");
  }
  const me = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${body.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "tablr-web",
    },
  });
  const user = await me.json();
  if (!user?.login) throw new Error("Could not read GitHub username");
  return String(user.login);
}
