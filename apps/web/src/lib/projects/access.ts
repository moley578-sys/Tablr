import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSetupUnlocked } from "@/lib/projects/status";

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

/** True when the caller owns the project or is an active team member. */
export async function requireProjectAccess(projectId: string) {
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

  let role: "owner" | "manager" | "staff" | null = null;
  if (project.owner_id === user.id) {
    role = "owner";
  } else {
    const { data: membership } = await supabase
      .from("team_members")
      .select("role")
      .eq("project_id", projectId)
      .eq("member_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    const r = membership?.role;
    if (r === "manager" || r === "staff" || r === "owner") role = r;
  }
  if (!role) return { error: "forbidden" as const, status: 403 as const };

  return { supabase, user, project, role };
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
  if (isSetupUnlocked(project.status, project.setup_unlocked)) return true;
  const { data: meeting } = await admin
    .from("appointments")
    .select("id")
    .eq("project_id", projectId)
    .eq("status", "scheduled")
    .limit(1)
    .maybeSingle();
  return Boolean(meeting);
}

