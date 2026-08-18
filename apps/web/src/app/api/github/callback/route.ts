import { NextResponse } from "next/server";
import { connectGithubAndTransfer } from "@/lib/github/connect";
import { exchangeGithubCode, readOAuthState } from "@/lib/github/oauth";
import { connectionsUnlockedForProject } from "@/lib/projects/access";
import { syncLatestProjectDist } from "@/lib/github/repository";
import { publicOrigin } from "@/lib/site-url";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code") || "";
  const stateRaw = url.searchParams.get("state") || "";
  const origin = publicOrigin();

  const state = readOAuthState(stateRaw);
  if (!state || !code) {
    return NextResponse.redirect(`${origin}/dashboard?github=error`);
  }

  try {
    if (!(await connectionsUnlockedForProject(state.projectId))) {
      return NextResponse.redirect(`${origin}/projects/${state.projectId}?github=locked`);
    }
    const login = await exchangeGithubCode(code);
    try {
      await syncLatestProjectDist(state.projectId);
    } catch {
      // Repo may already exist from an earlier generate.
    }
    await connectGithubAndTransfer({
      ownerId: state.ownerId,
      projectId: state.projectId,
      login,
    });
    return NextResponse.redirect(
      `${origin}/projects/${state.projectId}?github=transferred`,
    );
  } catch {
    return NextResponse.redirect(
      `${origin}/projects/${state.projectId}?github=error`,
    );
  }
}
