import { NextResponse } from "next/server";
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { createClient } from "@/lib/supabase/server";
import { distHasIndex } from "@/lib/engine/jobs";
import {
  canonicalPreviewPath,
  contentTypeFor,
  hydratePersistentPreviewFile,
  loadPreviewFromStorage,
  persistProjectPreview,
  previewHtmlBelongsToProject,
  resolvePreviewFile,
  stampPreviewHtml,
} from "@/lib/previews/persist";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function missingPreviewResponse(projectId: string) {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Preview not ready</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; background: #140d0a; color: #f7efe6; margin: 0; min-height: 100vh; display: grid; place-items: center; }
    main { max-width: 28rem; padding: 2rem; }
    p { color: #c2a98f; line-height: 1.5; }
    a { color: #f4ae24; }
  </style>
</head>
<body>
  <main>
    <h1>Preview not published yet</h1>
    <p>This restaurant's generated site is not in Tablr storage yet. Open the project and wait for the build to finish, or rebuild so the preview can be published.</p>
    <p><a href="/projects/${projectId}">Back to project</a></p>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-tablr-preview": "missing",
    },
  });
}

function previewFailure(step: string, error: unknown) {
  return NextResponse.json(
    {
      error: "preview_failed",
      step,
      message: errorMessage(error),
    },
    { status: 500 },
  );
}

async function loadPreviewGate(projectId: string) {
  const admin = createAdminClient();
  const withStatus = await admin
    .from("projects")
    .select("id, preview_status, restaurant_name")
    .eq("id", projectId)
    .maybeSingle();
  if (!withStatus.error && withStatus.data) {
    return {
      id: withStatus.data.id as string,
      previewStatus: (withStatus.data.preview_status as string) || "active",
      restaurantName: (withStatus.data.restaurant_name as string) || null,
    };
  }
  const basic = await admin
    .from("projects")
    .select("id, restaurant_name")
    .eq("id", projectId)
    .maybeSingle();
  if (!basic.data) return null;
  return {
    id: basic.data.id as string,
    previewStatus: "active",
    restaurantName: (basic.data.restaurant_name as string) || null,
  };
}

function withHtmlBase(body: Buffer, projectId: string, rel: string): Buffer {
  if (!contentTypeFor(rel).includes("text/html")) return body;
  let html = stampPreviewHtml(body.toString("utf8"), projectId);
  const href = `${canonicalPreviewPath(projectId)}/`;
  const tag = `<base href="${href}">`;
  if (/<base\s/i.test(html)) {
    html = html.replace(/<base\s[^>]*>/i, tag);
  } else if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (open) => `${open}\n    ${tag}`);
  } else {
    html = `${tag}\n${html}`;
  }
  return Buffer.from(html);
}

function mismatchPreviewResponse(projectId: string, restaurantName: string | null) {
  const name = restaurantName || "this restaurant";
  const html = `<!doctype html>
<html lang="en" data-tablr-project="${projectId}">
<head>
  <meta charset="utf-8" />
  <title>Home | ${name.replace(/</g, "")}</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; background: #140d0a; color: #f7efe6; margin: 0; min-height: 100vh; display: grid; place-items: center; }
    main { max-width: 32rem; padding: 2rem; }
    p { color: #c2a98f; line-height: 1.5; }
    a { color: #f4ae24; }
  </style>
</head>
<body>
  <main>
    <h1>${name.replace(/</g, "")}</h1>
    <p>The stored preview does not match this restaurant, so it is not shown here. Rebuild this project from Tablr admin to publish the correct site.</p>
    <p><a href="/projects/${projectId}">Back to project</a></p>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-tablr-preview": "mismatch",
    },
  });
}

function htmlBodyMatchesProject(
  body: Buffer,
  rel: string,
  projectId: string,
  restaurantName: string | null,
): boolean {
  if (!contentTypeFor(rel).includes("text/html")) return true;
  return previewHtmlBelongsToProject(body.toString("utf8"), projectId, restaurantName);
}

function previewFileResponse(body: Buffer, rel: string, projectId: string) {
  const payload = withHtmlBase(body, projectId, rel);
  return new NextResponse(new Uint8Array(payload), {
    status: 200,
    headers: {
      "content-type": contentTypeFor(rel),
      "cache-control": "public, max-age=60",
      "x-tablr-preview": "1",
    },
  });
}

async function serveProjectPreviewInner(opts: {
  projectId: string;
  segments?: string[];
}): Promise<NextResponse> {
  let step = "resolve_rel";
  const rel =
    opts.segments && opts.segments.length ? opts.segments.join("/") : "index.html";

  let project: Awaited<ReturnType<typeof loadPreviewGate>> | null = null;
  try {
    step = "load_preview_gate";
    project = await loadPreviewGate(opts.projectId);
  } catch (error) {
    return previewFailure(step, error);
  }
  if (!project) {
    return new NextResponse("Not found", { status: 404 });
  }

  if (project.previewStatus === "archived") {
    try {
      step = "archived_auth";
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const allowAdmin = user ? await isPlatformAdmin(user.id) : false;
      if (!allowAdmin) {
        return new NextResponse("This preview is no longer available.", {
          status: 404,
        });
      }
    } catch (error) {
      return previewFailure(step, error);
    }
  }

  let job: { id: string } | null = null;
  try {
    step = "load_latest_job";
    const admin = createAdminClient();
    const result = await admin
      .from("jobs")
      .select("id")
      .eq("project_id", opts.projectId)
      .order("created_at", { ascending: false })
      .limit(8);
    const rows = result.data ?? [];
    const withDist = rows.find((row) => distHasIndex(row.id as string));
    job = withDist
      ? { id: withDist.id as string }
      : rows[0]
        ? { id: rows[0].id as string }
        : null;
  } catch (error) {
    return previewFailure(step, error);
  }

  step = "resolve_local_preview";
  let file = resolvePreviewFile(opts.projectId, rel, job?.id);
  if (!file && job?.id) {
    try {
      step = "persist_local_preview";
      persistProjectPreview(opts.projectId, job.id);
    } catch (error) {
      return previewFailure(step, error);
    }
    step = "resolve_local_preview_after_persist";
    file = resolvePreviewFile(opts.projectId, rel, job.id);
  }

  if (file) {
    try {
      step = "read_local_preview";
      const body = fs.readFileSync(file);
      if (htmlBodyMatchesProject(body, rel, opts.projectId, project.restaurantName)) {
        return previewFileResponse(body, rel, opts.projectId);
      }
    } catch (error) {
      return previewFailure(step, error);
    }
  }

  try {
    step = "load_storage_preview";
    const stored = await loadPreviewFromStorage(opts.projectId, rel);
    if (stored) {
      if (htmlBodyMatchesProject(stored.body, rel, opts.projectId, project.restaurantName)) {
        try {
          step = "hydrate_local_preview";
          hydratePersistentPreviewFile(opts.projectId, rel, stored.body);
        } catch {
          // Serverless filesystems are often read-only. The bytes still serve.
        }
        return previewFileResponse(stored.body, rel, opts.projectId);
      }
      if (rel === "index.html" || !opts.segments?.length) {
        return mismatchPreviewResponse(opts.projectId, project.restaurantName);
      }
    }
  } catch (error) {
    return previewFailure(step, error);
  }

  if (file && (rel === "index.html" || !opts.segments?.length)) {
    return mismatchPreviewResponse(opts.projectId, project.restaurantName);
  }

  return missingPreviewResponse(opts.projectId);
}

export async function serveProjectPreview(opts: {
  projectId: string;
  segments?: string[];
}): Promise<NextResponse> {
  try {
    return await serveProjectPreviewInner(opts);
  } catch (error) {
    return previewFailure("serve_preview_unexpected", error);
  }
}
