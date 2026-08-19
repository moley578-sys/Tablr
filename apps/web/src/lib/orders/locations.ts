import fs from "node:fs";
import path from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";
import { distDir, jobDir } from "@/lib/engine/jobs";
import { persistentPreviewDir } from "@/lib/previews/persist";

export type LocationRecord = {
  id: string;
  source_id: string;
  name: string;
  address: string;
  sort_order: number;
};

export type LocationInput = {
  source_id?: string;
  id?: string;
  name?: string;
  address?: string;
};

function slugKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function sourceKey(
  rec: Record<string, unknown> | null,
  fallback: string,
  index: number,
) {
  const sourceId =
    rec && typeof rec.source_id === "string" ? rec.source_id.trim() : "";
  if (sourceId) return sourceId;
  const rawId = rec && rec.id != null ? String(rec.id).trim() : "";
  if (rawId) {
    if (/^(ext-|addr-|html-)/.test(rawId)) return rawId;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)) {
      return rawId;
    }
    return `ext-${rawId}`;
  }
  return `addr-${slugKey(fallback) || index}`;
}

function decodeEntities(value: string) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

export function parseLocationsFromHtml(html: string): LocationInput[] {
  const attr = html.match(/data-locations="([^"]*)"/);
  if (attr?.[1]) {
    try {
      const parsed = JSON.parse(decodeEntities(attr[1]));
      const normalized = Array.isArray(parsed)
        ? normalizeLocationInputs(parsed)
        : [];
      if (normalized.length) return normalized;
    } catch {
      // Fall through to location cards.
    }
  }
  const cards = [
    ...html.matchAll(
      /<article class="location-card">[\s\S]*?<h3>([^<]*)<\/h3>[\s\S]*?class="location-card-address">([^<]*)<\/p>/g,
    ),
  ];
  if (!cards.length) return [];
  return normalizeLocationInputs(
    cards.map((match, index) => ({
      source_id: `html-${index}`,
      name: decodeEntities(match[1] || ""),
      address: decodeEntities(match[2] || ""),
    })),
  );
}

function asAddress(entry: unknown): string {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  if (typeof entry !== "object") return "";
  const rec = entry as Record<string, unknown>;
  return String(rec.address || rec.formatted || "").trim();
}

export function normalizeLocationInputs(raw: unknown[]): LocationInput[] {
  const out: LocationInput[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    const rec = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const address = asAddress(entry);
    const name = rec ? String(rec.name || "").trim() : "";
    if (!address && !name) return;
    const source = sourceKey(rec, address || name, index);
    const key = (address || name)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join(" ");
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({
      source_id: source,
      name: name || address.split(",")[0] || `Location ${index + 1}`,
      address,
    });
  });
  return out;
}

export function readLocationsFromJob(jobId: string): LocationInput[] {
  const candidates = [
    path.join(distDir(jobId), "locations.json"),
    path.join(jobDir(jobId), "dist", "locations.json"),
  ];
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.locations)
          ? parsed.locations
          : [];
      const normalized = normalizeLocationInputs(rows);
      if (normalized.length) return normalized;
    } catch {
      // try brand file
    }
  }
  try {
    const brand = JSON.parse(
      fs.readFileSync(path.join(jobDir(jobId), "brand_colors.json"), "utf8"),
    );
    const rows = brand?.brand_entities?.locations;
    if (Array.isArray(rows)) return normalizeLocationInputs(rows);
  } catch {
    return [];
  }
  return [];
}

export async function readLocationsFromStoredPreview(
  projectId: string,
): Promise<LocationInput[]> {
  const admin = createAdminClient();
  const json = await admin.storage
    .from("site-artifacts")
    .download(`${projectId}/preview/locations.json`);
  if (json.data && !json.error) {
    try {
      const parsed = JSON.parse(await json.data.text());
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.locations)
          ? parsed.locations
          : [];
      const normalized = normalizeLocationInputs(rows);
      if (normalized.length) return normalized;
    } catch {
      // Fall through to HTML.
    }
  }
  const htmlFile = await admin.storage
    .from("site-artifacts")
    .download(`${projectId}/preview/index.html`);
  if (htmlFile.data && !htmlFile.error) {
    return parseLocationsFromHtml(await htmlFile.data.text());
  }
  return [];
}

export async function syncProjectLocations(opts: {
  projectId: string;
  ownerId: string;
  jobId?: string | null;
  locations?: LocationInput[];
}): Promise<LocationRecord[]> {
  let incoming =
    opts.locations && opts.locations.length
      ? normalizeLocationInputs(opts.locations)
      : opts.jobId
        ? readLocationsFromJob(opts.jobId)
        : [];
  if (!incoming.length) {
    incoming = await readLocationsFromStoredPreview(opts.projectId);
  }
  const admin = createAdminClient();
  if (!incoming.length) {
    const { data } = await admin
      .from("project_locations")
      .select("id, source_id, name, address, sort_order")
      .eq("project_id", opts.projectId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    return (data as LocationRecord[]) || [];
  }

  const keep = new Set(incoming.map((row) => row.source_id));
  const { data: existing } = await admin
    .from("project_locations")
    .select("id, source_id")
    .eq("project_id", opts.projectId);
  const bySource = new Map(
    ((existing || []) as { id: string; source_id: string }[]).map((row) => [
      row.source_id,
      row.id,
    ]),
  );

  for (const [index, loc] of incoming.entries()) {
    const sourceId = loc.source_id || `loc-${index}`;
    const patch = {
      project_id: opts.projectId,
      owner_id: opts.ownerId,
      source_id: sourceId,
      name: loc.name || `Location ${index + 1}`,
      address: loc.address || "",
      sort_order: index,
      is_active: true,
    };
    if (bySource.has(sourceId)) {
      await admin
        .from("project_locations")
        .update(patch)
        .eq("id", bySource.get(sourceId)!);
    } else {
      await admin.from("project_locations").insert(patch);
    }
  }

  for (const row of existing || []) {
    if (!keep.has(row.source_id)) {
      await admin
        .from("project_locations")
        .update({ is_active: false })
        .eq("id", row.id);
    }
  }

  const { data } = await admin
    .from("project_locations")
    .select("id, source_id, name, address, sort_order")
    .eq("project_id", opts.projectId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  return (data as LocationRecord[]) || [];
}

export async function listProjectLocations(
  projectId: string,
): Promise<LocationRecord[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("project_locations")
    .select("id, source_id, name, address, sort_order")
    .eq("project_id", projectId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  return (data as LocationRecord[]) || [];
}

export function locationsAttr(locations: LocationRecord[]): string {
  return JSON.stringify(
    locations.map((loc) => ({
      id: loc.id,
      source_id: loc.source_id,
      name: loc.name,
      address: loc.address,
    })),
  ).replace(/"/g, "&quot;");
}

export function writeLocationsJsonToPreview(
  projectId: string,
  locations: LocationRecord[],
) {
  const dir = persistentPreviewDir(projectId);
  if (!fs.existsSync(dir)) return;
  fs.writeFileSync(
    path.join(dir, "locations.json"),
    JSON.stringify({ locations }, null, 2),
  );
}
