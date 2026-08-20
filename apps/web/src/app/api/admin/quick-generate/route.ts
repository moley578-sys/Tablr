import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { startProjectBuild } from "@/lib/engine/start-build";
import { canonicalPreviewUrl } from "@/lib/previews/persist";

/**
 * POST /api/admin/quick-generate
 * Body: { url: string, restaurant_name?: string }
 *
 * Creates an admin-owned project from a source URL, kicks off the engine,
 * and returns the preview URL immediately. No customer account needed.
 */
export async function POST(req: Request) {
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const url = String(body.url || "").trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return NextResponse.json(
      { error: "A valid https:// restaurant URL is required." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  // Check if we already have a project for this exact URL owned by this admin.
  const { data: existing } = await admin
    .from("projects")
    .select("id, status, restaurant_name")
    .eq("source_url", url)
    .eq("owner_id", ctx.user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let projectId: string;

  if (existing) {
    projectId = existing.id;
  } else {
    const restaurantName = String(body.restaurant_name || "").trim() || null;
    const { data: project, error } = await admin
      .from("projects")
      .insert({
        owner_id: ctx.user.id,
        source_url: url,
        restaurant_name: restaurantName,
        status: "preview",
      })
      .select("id")
      .single();
    if (error || !project) {
      return NextResponse.json(
        { error: error?.message || "Could not create project" },
        { status: 500 },
      );
    }
    projectId = project.id;
  }

  // Always start a fresh engine run from admin — do not reuse a stuck job.
  const started = await startProjectBuild({ projectId, force: true });
  if ("error" in started) {
    return NextResponse.json(
      { error: started.error, projectId },
      { status: started.status },
    );
  }

  return NextResponse.json({
    projectId,
    jobId: started.jobId,
    jobStatus: started.status,
    previewUrl: canonicalPreviewUrl(projectId),
    adminUrl: `/admin/projects/${projectId}`,
  });
}
