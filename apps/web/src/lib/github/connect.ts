import { createAdminClient } from "@/lib/supabase/admin";
import { transferProjectRepository } from "@/lib/github/repository";

export type GithubPublicStatus = {
  connected: boolean;
  login: string | null;
  repoUrl: string | null;
  transferStatus: string | null;
};

export async function getGithubPublicStatus(
  ownerId: string,
  repoUrl: string | null,
): Promise<GithubPublicStatus> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("owner_connections")
    .select("status, external_account_id, metadata")
    .eq("owner_id", ownerId)
    .eq("provider", "github")
    .maybeSingle();
  const meta = (data?.metadata || {}) as Record<string, unknown>;
  return {
    connected: data?.status === "connected",
    login: data?.external_account_id || null,
    repoUrl,
    transferStatus:
      typeof meta.transfer_status === "string" ? meta.transfer_status : null,
  };
}

/** Save their GitHub username and transfer the modernized-site repo to them. */
export async function connectGithubAndTransfer(opts: {
  ownerId: string;
  projectId: string;
  login: string;
}) {
  const login = opts.login.replace(/^@/, "").trim();
  const result = await transferProjectRepository(opts.projectId, login);

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("owner_connections")
    .select("id")
    .eq("owner_id", opts.ownerId)
    .eq("provider", "github")
    .maybeSingle();

  const row = {
    owner_id: opts.ownerId,
    provider: "github" as const,
    status: "connected" as const,
    external_account_id: result.transferredTo,
    metadata: {
      project_id: opts.projectId,
      transfer_status: "pending_acceptance",
      repo_url: result.repoUrl,
    },
  };

  if (existing?.id) {
    await admin.from("owner_connections").update(row).eq("id", existing.id);
  } else {
    await admin.from("owner_connections").insert(row);
  }

  return result;
}
