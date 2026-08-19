import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { readJobStatus } from "@/lib/engine/jobs";
import { notifyProjectOwner } from "@/lib/notifications";
import { PROJECT_STATUS } from "@/lib/projects/status";
import {
  isBlankRestaurantName,
  readBrandNameForJob,
} from "@/lib/projects/display-name";
import {
  finalizePersistentPreview,
  canonicalPreviewPath,
  persistProjectPreview,
  syncPreviewToStorage,
} from "@/lib/previews/persist";
import { applyRestaurantCheckoutToJob } from "@/lib/stripe/restaurant";
import { syncLatestProjectDist } from "@/lib/github/repository";
import { syncProjectLocations } from "@/lib/orders/locations";

const IN_PROGRESS = ["scraping", "generating", "polishing", "verifying"];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let step = "params";
  try {
    const { id } = await params;
    step = "create_client";
    const supabase = await createClient();
    step = "get_user";
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    step = "load_project";
    const { data: project } = await supabase
      .from("projects")
      .select("id, owner_id, status, restaurant_name")
      .eq("id", id)
      .maybeSingle();
    if (!project) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    if (project.owner_id !== user.id) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    step = "load_job";
    const { data: job } = await supabase
      .from("jobs")
      .select("id, status, stage, error")
      .eq("project_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!job) {
      return NextResponse.json({ status: "none" });
    }

    const fileStatus = readJobStatus(job.id);
    const status = fileStatus?.status || job.status;
    const stage = fileStatus?.stage || job.stage || "";
    const pct = typeof fileStatus?.pct === "number" ? fileStatus.pct : null;
    const previewUrl = canonicalPreviewPath(id);

    if (status === "done") {
      const justFinished = job.status !== "done";
      if (justFinished) {
        await supabase
          .from("jobs")
          .update({
            status: "done",
            stage: "Ready",
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);
      }
      if (
        project.status === PROJECT_STATUS.GENERATING ||
        project.status === PROJECT_STATUS.DRAFT ||
        project.status === PROJECT_STATUS.CHANGES_REQUESTED
      ) {
        const restaurantName = readBrandNameForJob(job.id) || undefined;
        await supabase
          .from("projects")
          .update({
            status: PROJECT_STATUS.GENERATED,
            ...(restaurantName ? { restaurant_name: restaurantName } : {}),
          })
          .eq("id", id);
        await notifyProjectOwner({
          projectId: id,
          ownerId: user.id,
          kind: "preview_ready",
          title: "Your site preview is ready",
          body: "Review the generated site. Nothing is live yet.",
        });
      } else if (isBlankRestaurantName(project.restaurant_name)) {
        const restaurantName = readBrandNameForJob(job.id);
        if (restaurantName) {
          await supabase
            .from("projects")
            .update({ restaurant_name: restaurantName })
            .eq("id", id);
        }
      }
      const { data: existing } = await supabase
        .from("artifacts")
        .select("id")
        .eq("job_id", job.id)
        .eq("kind", "preview")
        .limit(1)
        .maybeSingle();
      if (!existing) {
        await supabase.from("artifacts").insert({
          job_id: job.id,
          owner_id: user.id,
          kind: "preview",
          public_url: previewUrl,
        });
      }
      try {
        await finalizePersistentPreview({
          projectId: id,
          jobId: job.id,
          hadPreview: Boolean(existing),
        });
      } catch {
        persistProjectPreview(id, job.id);
        try {
          await syncPreviewToStorage(id, job.id);
        } catch {
          // Disk copy still serves this host; the next poll retries storage.
        }
      }
      if (justFinished) {
        try {
          await syncProjectLocations({
            projectId: id,
            ownerId: project.owner_id,
            jobId: job.id,
          });
        } catch {
          // Location picker can still be filled when they connect Stripe.
        }
        try {
          await applyRestaurantCheckoutToJob(id, project.owner_id, job.id);
        } catch {
          // Preview stays on inquiry until they connect Stripe.
        }
        try {
          await syncLatestProjectDist(id);
        } catch {
          // Preview is still ready if GitHub is missing or the repo already exists.
        }
      }
      return NextResponse.json({ status: "done", stage: "Ready", pct: 100, previewUrl });
    }

    if (status === "failed") {
      if (job.status !== "failed") {
        await supabase
          .from("jobs")
          .update({
            status: "failed",
            stage: "Failed",
            error: fileStatus?.error || "Build failed",
          })
          .eq("id", job.id);
      }
      return NextResponse.json({
        status: "failed",
        stage: "Build failed",
        error: fileStatus?.error || job.error || "Build failed",
      });
    }

    const dbStatus = IN_PROGRESS.includes(status) ? status : "generating";
    if (job.status !== dbStatus || job.stage !== stage) {
      await supabase
        .from("jobs")
        .update({ status: dbStatus, stage })
        .eq("id", job.id);
    }

    return NextResponse.json({ status, stage, pct });
  } catch (error) {
    return NextResponse.json(
      {
        error: "status_route_failed",
        step,
        message: errorMessage(error),
      },
      { status: 500 },
    );
  }
}
