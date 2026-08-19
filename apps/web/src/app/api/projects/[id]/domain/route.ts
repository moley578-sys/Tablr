import { NextResponse } from "next/server";
import { requireProjectOwner } from "@/lib/projects/access";
import { isSetupUnlocked } from "@/lib/projects/status";
import { domainFromSourceUrl } from "@/lib/domains/parse";
import { domainRecommendation } from "@/lib/domains/recommend";
import {
  getCurrentDomain,
  isDomainParseError,
  saveProjectDomain,
  toPublic,
} from "@/lib/domains/service";
import { vercelSiteHost, vercelSiteName } from "@/lib/site-url";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectOwner(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  const row = await getCurrentDomain(id);
  const suggestedDomain = domainFromSourceUrl(ctx.project.source_url);
  const recommendation = domainRecommendation({
    sourceUrl: ctx.project.source_url,
    restaurantName: ctx.project.restaurant_name,
  });
  return NextResponse.json({
    ...toPublic(row),
    suggestedDomain,
    recommendedDomain: recommendation.recommendedDomain,
    needsRegistration: recommendation.needsRegistration,
    registrar: recommendation.registrar,
    recommendationRationale: recommendation.rationale,
    sourceUrl: ctx.project.source_url,
    restaurantName: ctx.project.restaurant_name,
    vercelSiteHost: vercelSiteHost(),
    vercelSiteName: vercelSiteName(),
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
  if (!isSetupUnlocked(ctx.project.status, ctx.project.setup_unlocked)) {
    return NextResponse.json(
      { error: "Connect the domain after Tablr verifies the $250 payment." },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const recommendation = domainRecommendation({
    sourceUrl: ctx.project.source_url,
    restaurantName: ctx.project.restaurant_name,
  });
  const input =
    String(body.domain || "").trim() ||
    domainFromSourceUrl(ctx.project.source_url) ||
    "";
  try {
    const saved = await saveProjectDomain({
      projectId: id,
      ownerId: ctx.user.id,
      input,
      dnsProvider: body.dnsProvider ? String(body.dnsProvider) : undefined,
    });
    return NextResponse.json({
      ok: true,
      ...saved,
      suggestedDomain: domainFromSourceUrl(ctx.project.source_url),
      recommendedDomain: recommendation.recommendedDomain,
      needsRegistration: recommendation.needsRegistration,
      registrar: recommendation.registrar,
      recommendationRationale: recommendation.rationale,
      sourceUrl: ctx.project.source_url,
      restaurantName: ctx.project.restaurant_name,
      vercelSiteHost: vercelSiteHost(),
      vercelSiteName: vercelSiteName(),
    });
  } catch (err) {
    const status = isDomainParseError(err) ? 400 : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save domain" },
      { status },
    );
  }
}
