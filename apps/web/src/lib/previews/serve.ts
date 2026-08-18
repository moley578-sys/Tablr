import { NextResponse } from "next/server";
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { createClient } from "@/lib/supabase/server";
import {
  canonicalPreviewPath,
  contentTypeFor,
  hydratePersistentPreviewFile,
  loadPreviewFromStorage,
  persistProjectPreview,
  resolvePreviewFile,
} from "@/lib/previews/persist";

async function loadPreviewGate(projectId: string) {
  const admin = createAdminClient();
  const withStatus = await admin
    .from("projects")
    .select("id, preview_status")
    .eq("id", projectId)
    .maybeSingle();
  if (!withStatus.error && withStatus.data) {
    return {
      id: withStatus.data.id as string,
      previewStatus: (withStatus.data.preview_status as string) || "active",
    };
  }
  const basic = await admin
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .maybeSingle();
  if (!basic.data) return null;
  return { id: basic.data.id as string, previewStatus: "active" };
}

function withHtmlBase(body: Buffer, projectId: string, rel: string): Buffer {
  if (!contentTypeFor(rel).includes("text/html")) return body;
  const html = body.toString("utf8");
  if (/<base\s/i.test(html)) return body;
  const href = `${canonicalPreviewPath(projectId)}/`;
  const tag = `<base href="${href}">`;
  if (/<head[^>]*>/i.test(html)) {
    return Buffer.from(html.replace(/<head[^>]*>/i, (open) => `${open}\n    ${tag}`));
  }
  return Buffer.from(`${tag}\n${html}`);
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
  const rel =
    opts.segments && opts.segments.length ? opts.segments.join("/") : "index.html";

  let project: Awaited<ReturnType<typeof loadPreviewGate>> | null = null;
  try {
    project = await loadPreviewGate(opts.projectId);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
  if (!project) {
    return new NextResponse("Not found", { status: 404 });
  }

  if (project.previewStatus === "archived") {
    try {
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
    } catch {
      return new NextResponse("This preview is no longer available.", {
        status: 404,
      });
    }
  }

  let job: { id: string } | null = null;
  try {
    const admin = createAdminClient();
    const result = await admin
      .from("jobs")
      .select("id")
      .eq("project_id", opts.projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    job = result.data ? { id: result.data.id as string } : null;
  } catch {
    job = null;
  }

  let file = resolvePreviewFile(opts.projectId, rel, job?.id);
  if (!file && job?.id) {
    try {
      persistProjectPreview(opts.projectId, job.id);
    } catch {
      // Vercel may not have a writable local preview dir; fall back to storage.
    }
    file = resolvePreviewFile(opts.projectId, rel, job.id);
  }

  if (file) {
    try {
      return previewFileResponse(fs.readFileSync(file), rel, opts.projectId);
    } catch {
      // If the file vanished between resolve and read, fall through to storage.
    }
  }

  try {
    const stored = await loadPreviewFromStorage(opts.projectId, rel);
    if (stored) {
      try {
        hydratePersistentPreviewFile(opts.projectId, rel, stored.body);
      } catch {
        // Serving from storage is enough; disk hydrate is optional.
      }
      return previewFileResponse(stored.body, rel, opts.projectId);
    }
  } catch {
    // Fall through to 404.
  }

  return new NextResponse("Not found", { status: 404 });
}

export async function serveProjectPreview(opts: {
  projectId: string;
  segments?: string[];
}): Promise<NextResponse> {
  try {
    return await serveProjectPreviewInner(opts);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
