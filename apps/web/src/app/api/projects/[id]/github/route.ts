import { NextResponse } from "next/server";
import { requireProjectOwner, connectionsUnlockedForProject } from "@/lib/projects/access";
import { connectGithubAndTransfer, getGithubPublicStatus } from "@/lib/github/connect";
import { githubOAuthConfigured } from "@/lib/github/oauth";
import { syncLatestProjectDist } from "@/lib/github/repository";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  const status = await getGithubPublicStatus(
    ctx.user.id,
    ctx.project.github_repository_url,
  );
  return NextResponse.json({
    ...status,
    oauth: githubOAuthConfigured(),
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }

  const unlocked = await connectionsUnlockedForProject(id);
  if (!unlocked) {
    return NextResponse.json(
      { error: "Setup unlocks after Tablr confirms your meeting." },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const login = String(body.login || body.username || "").trim();
  if (!login) {
    return NextResponse.json(
      { error: "Enter the restaurant owner's GitHub username." },
      { status: 400 },
    );
  }

  try {
    try {
      await syncLatestProjectDist(id);
    } catch {
      // Transfer can still proceed if the repo already exists.
    }
    const result = await connectGithubAndTransfer({
      ownerId: ctx.user.id,
      projectId: id,
      login,
    });
    return NextResponse.json({
      ok: true,
      login: result.transferredTo,
      repoUrl: result.repoUrl,
      transferStatus: "pending_acceptance",
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not transfer the repository",
      },
      { status: 400 },
    );
  }
}
