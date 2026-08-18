import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROJECT_STATUS } from "@/lib/projects/status";

const CONNECTION_STATUSES = new Set([
  PROJECT_STATUS.ADMIN_REVIEW,
  PROJECT_STATUS.APPROVED,
  PROJECT_STATUS.PAYMENT_PENDING,
  PROJECT_STATUS.AWAITING_PAYMENT,
  PROJECT_STATUS.PAYMENT_VERIFIED,
  PROJECT_STATUS.PAID,
  PROJECT_STATUS.SETUP,
  PROJECT_STATUS.LIVE,
  PROJECT_STATUS.DEPLOYED,
]);

export async function requireProjectOwner(projectId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "unauthorized" as const, status: 401 as const };

  const { data: project } = await supabase
    .from("projects")
    .select(
      "id, owner_id, restaurant_name, source_url, status, setup_unlocked, github_repository_url, github_repository_name, github_repository_owner",
    )
    .eq("id", projectId)
    .maybeSingle();

  if (!project) return { error: "not found" as const, status: 404 as const };
  if (project.owner_id !== user.id) {
    return { error: "forbidden" as const, status: 403 as const };
  }

  return { supabase, user, project };
}

/** Stripe + GitHub setup unlocks after the operator confirms the meeting. */
export async function connectionsUnlockedForProject(projectId: string) {
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("status, setup_unlocked")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return false;
  if (project.setup_unlocked) return true;
  if (CONNECTION_STATUSES.has(project.status as typeof PROJECT_STATUS[keyof typeof PROJECT_STATUS])) return true;
  const { data: meeting } = await admin
    .from("appointments")
    .select("id")
    .eq("project_id", projectId)
    .eq("status", "scheduled")
    .limit(1)
    .maybeSingle();
  return Boolean(meeting);
}

