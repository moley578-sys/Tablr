import fs from "node:fs";
import path from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";
import { distDir } from "@/lib/engine/jobs";
import {
  loadPreviewBundleFromStorage,
  walkFiles,
} from "@/lib/previews/persist";

type ProjectRepo = {
  id: string;
  restaurant_name: string | null;
  owner_id: string;
  github_repository_id: number | null;
  github_repository_name: string | null;
  github_repository_owner: string | null;
  github_repository_url: string | null;
};

type GithubApiBody = Record<string, unknown> | null;

type GithubRepoPayload = {
  id: number;
  name: string;
  html_url: string;
  owner: { login: string };
};

function githubHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "tablr-web",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "tablr-site"
  );
}

function tokenOrThrow() {
  const token = (process.env.GITHUB_TOKEN || "").trim();
  if (!token) {
    throw new Error(
      "GITHUB_TOKEN is missing in this deployment. In Vercel: name it exactly GITHUB_TOKEN, enable Production, then Redeploy (env changes do not apply to the old build).",
    );
  }
  return token;
}

async function githubJson(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; body: GithubApiBody }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...githubHeaders(token),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let body: GithubApiBody = null;
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    } else if (parsed == null) {
      body = null;
    } else {
      body = { value: parsed };
    }
  } catch {
    body = { message: text };
  }
  return { ok: res.ok, status: res.status, body };
}

function asGithubRepo(body: GithubApiBody): GithubRepoPayload | null {
  if (!body) return null;
  const owner = body.owner;
  if (
    typeof body.id !== "number" ||
    typeof body.name !== "string" ||
    typeof body.html_url !== "string" ||
    !owner ||
    typeof owner !== "object" ||
    typeof (owner as { login?: unknown }).login !== "string"
  ) {
    return null;
  }
  return {
    id: body.id,
    name: body.name,
    html_url: body.html_url,
    owner: { login: (owner as { login: string }).login },
  };
}

async function tokenOwner(token: string): Promise<string> {
  const configured = (process.env.GITHUB_ORG || process.env.GITHUB_OWNER || "").trim();
  if (configured) return configured;
  const me = await githubJson("https://api.github.com/user", token);
  const login = me.body?.login;
  if (!me.ok || typeof login !== "string" || !login) {
    throw new Error("Could not resolve GitHub user from GITHUB_TOKEN");
  }
  return login;
}

async function getRepo(token: string, owner: string, name: string) {
  const res = await githubJson(
    `https://api.github.com/repos/${owner}/${name}`,
    token,
  );
  return res.ok ? asGithubRepo(res.body) : null;
}

async function persistRepo(projectId: string, repo: GithubRepoPayload) {
  const admin = createAdminClient();
  const patch = {
    github_repository_id: repo.id,
    github_repository_name: repo.name,
    github_repository_owner: repo.owner.login,
    github_repository_url: repo.html_url,
  };
  await admin.from("projects").update(patch).eq("id", projectId);
  return patch;
}

async function createRepo(token: string, _owner: string, repoName: string, description: string) {
  const org = (process.env.GITHUB_ORG || "").trim();
  const payload = {
    name: repoName,
    description,
    private: true,
    auto_init: true,
  };

  if (org) {
    const orgRes = await githubJson(`https://api.github.com/orgs/${org}/repos`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (orgRes.ok) return asGithubRepo(orgRes.body);
    if (orgRes.status !== 422 && orgRes.status !== 404 && orgRes.status !== 403) {
      throw new Error(`GitHub repo creation failed: ${JSON.stringify(orgRes.body)}`);
    }
  }

  const userRes = await githubJson("https://api.github.com/user/repos", token, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (userRes.ok) return asGithubRepo(userRes.body);
  if (userRes.status === 422) return null;
  throw new Error(`GitHub repo creation failed: ${JSON.stringify(userRes.body)}`);
}

/** Create a private repo for the modernized site, or attach the existing one and update it. */
export async function ensureProjectRepository(
  projectId: string,
  opts: { forceNew?: boolean } = {},
): Promise<ProjectRepo & { created: boolean }> {
  const token = tokenOrThrow();
  const admin = createAdminClient();
  const { data: project, error } = await admin
    .from("projects")
    .select(
      "id, restaurant_name, owner_id, github_repository_id, github_repository_name, github_repository_owner, github_repository_url",
    )
    .eq("id", projectId)
    .single();
  if (error || !project) throw new Error("Project not found");

  const ownerLogin = await tokenOwner(token);

  if (
    !opts.forceNew &&
    project.github_repository_owner &&
    project.github_repository_name
  ) {
    const existing = await getRepo(
      token,
      project.github_repository_owner,
      project.github_repository_name,
    );
    if (existing) {
      return { ...(project as ProjectRepo), created: false };
    }
  }

  const base = slugify(project.restaurant_name || `tablr-${projectId.slice(0, 8)}`);
  const stamp = Date.now().toString(36).slice(-5);
  const repoName = opts.forceNew
    ? `${base}-${projectId.slice(0, 6)}-${stamp}`
    : `${base}-${projectId.slice(0, 8)}`;
  const description = `Tablr modernized site for ${project.restaurant_name || "restaurant"}`;

  if (!opts.forceNew) {
    const found =
      (await getRepo(token, ownerLogin, repoName)) ||
      (await getRepo(token, ownerLogin, base));
    if (found) {
      const saved = await persistRepo(projectId, found);
      return { ...(project as ProjectRepo), ...saved, created: false };
    }
  }

  const created = await createRepo(token, ownerLogin, repoName, description);
  if (created) {
    const saved = await persistRepo(projectId, created);
    return { ...(project as ProjectRepo), ...saved, created: true };
  }

  if (!opts.forceNew) {
    const raced = await getRepo(token, ownerLogin, repoName);
    if (raced) {
      const saved = await persistRepo(projectId, raced);
      return { ...(project as ProjectRepo), ...saved, created: false };
    }
  }

  throw new Error("GitHub repository already exists but could not be opened with this token");
}

async function collectDistFiles(
  projectId: string,
  jobId: string,
): Promise<{ rel: string; contentBase64: string }[]> {
  const root = distDir(jobId);
  if (fs.existsSync(root)) {
    return walkFiles(root).map((rel) => {
      const filePath = path.join(root, ...rel.split("/"));
      return {
        rel,
        contentBase64: fs.readFileSync(filePath).toString("base64"),
      };
    });
  }

  const fromStorage = await loadPreviewBundleFromStorage(projectId);
  if (fromStorage.length) {
    return fromStorage.map(({ rel, body }) => ({
      rel,
      contentBase64: body.toString("base64"),
    }));
  }

  throw new Error(
    "No site files found on this server or in Supabase storage (site-artifacts). Rebuild the project so the preview uploads, confirm the preview URL loads, then Sync again.",
  );
}

/** Push latest dist/ into the project's repo (create the repo first if needed). */
export async function syncProjectDistToGitHub(
  projectId: string,
  jobId: string,
  opts: { forceNew?: boolean } = {},
): Promise<{ pushed: string[]; repoUrl: string | null; created: boolean }> {
  const token = tokenOrThrow();
  const repoInfo = await ensureProjectRepository(projectId, {
    forceNew: opts.forceNew,
  });
  const owner = repoInfo.github_repository_owner;
  const name = repoInfo.github_repository_name;
  if (!owner || !name) throw new Error("Repository not configured for project");

  const files = await collectDistFiles(projectId, jobId);
  const headers = githubHeaders(token);
  const branch = (process.env.GITHUB_BRANCH || "main").trim();
  const apiBase = `https://api.github.com/repos/${owner}/${name}/contents`;
  const pushed: string[] = [];

  for (const file of files) {
    const url = `${apiBase}/${file.rel
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/")}`;

    let sha: string | undefined;
    const head = await fetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers });
    if (head.ok) {
      const existing = await head.json();
      sha = existing.sha;
    }

    const put = await fetch(url, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Tablr sync ${new Date().toISOString()}`,
        content: file.contentBase64,
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (!put.ok) {
      throw new Error(`Failed to push ${file.rel}: ${await put.text()}`);
    }
    pushed.push(file.rel);
  }

  const admin = createAdminClient();
  await admin
    .from("projects")
    .update({ github_last_synced_at: new Date().toISOString() })
    .eq("id", projectId);

  return {
    pushed,
    repoUrl: repoInfo.github_repository_url,
    created: repoInfo.created,
  };
}

/** Transfer the Tablr-owned repo to the restaurant's GitHub user. They must accept the invite. */
export async function transferProjectRepository(
  projectId: string,
  newOwnerLogin: string,
): Promise<{ repoUrl: string | null; transferredTo: string }> {
  const token = tokenOrThrow();
  const login = newOwnerLogin.replace(/^@/, "").trim();
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(login)) {
    throw new Error("That does not look like a GitHub username.");
  }

  const repoInfo = await ensureProjectRepository(projectId);
  const owner = repoInfo.github_repository_owner;
  const name = repoInfo.github_repository_name;
  if (!owner || !name) throw new Error("Repository not configured for project");

  if (owner.toLowerCase() === login.toLowerCase()) {
    return { repoUrl: repoInfo.github_repository_url, transferredTo: login };
  }

  const res = await githubJson(
    `https://api.github.com/repos/${owner}/${name}/transfer`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ new_owner: login }),
    },
  );

  if (!res.ok && res.status !== 201 && res.status !== 202) {
    const message =
      typeof res.body?.message === "string"
        ? res.body.message
        : JSON.stringify(res.body);
    throw new Error(
      `GitHub could not transfer the repo to @${login}. They need a GitHub account with that username. ${message}`,
    );
  }

  const admin = createAdminClient();
  await admin
    .from("projects")
    .update({
      github_repository_owner: login,
      github_repository_url: `https://github.com/${login}/${name}`,
    })
    .eq("id", projectId);

  return {
    repoUrl: `https://github.com/${login}/${name}`,
    transferredTo: login,
  };
}

export async function latestJobId(projectId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: job } = await admin
    .from("jobs")
    .select("id")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return job?.id ?? null;
}

/** Create or attach the repo, then push the latest dist if a build exists. */
export async function syncLatestProjectDist(projectId: string): Promise<{
  created: boolean;
  repoUrl: string | null;
  pushed?: string[];
}> {
  const jobId = await latestJobId(projectId);
  if (!jobId) {
    const repo = await ensureProjectRepository(projectId);
    return { created: repo.created, repoUrl: repo.github_repository_url };
  }
  const root = distDir(jobId);
  if (!fs.existsSync(root)) {
    const repo = await ensureProjectRepository(projectId);
    return { created: repo.created, repoUrl: repo.github_repository_url };
  }
  return syncProjectDistToGitHub(projectId, jobId);
}

export function applyCheckoutUrlToDist(jobId: string, checkoutUrl: string) {
  const root = distDir(jobId);
  if (!fs.existsSync(root)) return;
  const safe = checkoutUrl.replace(/"/g, "&quot;");
  for (const rel of walkFiles(root)) {
    if (!rel.endsWith(".html")) continue;
    const full = path.join(root, ...rel.split("/"));
    let html = fs.readFileSync(full, "utf8");
    html = html.replace(
      /data-checkout-url="[^"]*"/g,
      `data-checkout-url="${safe}"`,
    );
    html = html.replace(/data-checkout-mode="[^"]*"/g, `data-checkout-mode="stripe"`);
    html = html.replace(
      /https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]+/g,
      checkoutUrl,
    );
    fs.writeFileSync(full, html);
  }
}
