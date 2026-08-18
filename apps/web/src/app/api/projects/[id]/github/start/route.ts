import { NextResponse } from "next/server";
import { requireProjectOwner, connectionsUnlockedForProject } from "@/lib/projects/access";
import {
  githubAuthorizeUrl,
  githubOAuthConfigured,
  signOAuthState,
} from "@/lib/github/oauth";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  if (!githubOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          "GitHub OAuth is not configured. Paste the restaurant GitHub username instead.",
      },
      { status: 400 },
    );
  }
  const unlocked = await connectionsUnlockedForProject(id);
  if (!unlocked) {
    return NextResponse.json(
      { error: "Setup unlocks after Tablr confirms your meeting." },
      { status: 403 },
    );
  }
  const state = signOAuthState({
    projectId: id,
    ownerId: ctx.user.id,
    ts: Date.now(),
  });
  return NextResponse.redirect(githubAuthorizeUrl(state));
}
