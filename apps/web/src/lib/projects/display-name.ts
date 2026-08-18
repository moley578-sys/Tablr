import fs from "node:fs";
import path from "node:path";
import { jobDir } from "@/lib/engine/jobs";
import { isBetaActive } from "@/lib/beta/config";

const UNTITLED = /^(untitled(\s+restaurant)?|your restaurant|restaurant)$/i;

export function isBlankRestaurantName(name?: string | null): boolean {
  const n = (name || "").trim();
  return !n || UNTITLED.test(n);
}

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function nameFromBrand(brand: unknown): string | null {
  if (!brand || typeof brand !== "object") return null;
  const b = brand as Record<string, unknown>;
  const entities =
    b.brand_entities && typeof b.brand_entities === "object"
      ? (b.brand_entities as Record<string, unknown>)
      : null;
  const raw =
    stringField(entities?.name) ||
    stringField(b.name) ||
    stringField(b.business_name);
  if (!raw) return null;
  const name = raw.trim();
  return isBlankRestaurantName(name) ? null : name;
}

export function readBrandNameForJob(jobId: string): string | null {
  try {
    const brand = JSON.parse(
      fs.readFileSync(path.join(jobDir(jobId), "brand_colors.json"), "utf8"),
    );
    return nameFromBrand(brand);
  } catch {
    return null;
  }
}

/** Last-resort label from the original website host. */
export function nameFromSourceUrl(sourceUrl?: string | null): string | null {
  if (!sourceUrl) return null;
  try {
    const host = new URL(
      /^https?:\/\//i.test(sourceUrl) ? sourceUrl : `https://${sourceUrl}`,
    ).hostname.replace(/^www\./i, "");
    if (!host) return null;
    const labels = host.split(".").filter(Boolean);
    const platforms = new Set([
      "ordercounter",
      "toasttab",
      "square",
      "squarespace",
      "wixsite",
      "myshopify",
      "godaddysites",
      "weebly",
      "wordpress",
    ]);
    const pick =
      labels.length >= 3 && platforms.has(labels[1])
        ? labels[0]
        : labels[0];
    const words = pick.replace(/[-_]+/g, " ").trim();
    if (!words || words.length < 3) return null;
    return words.replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return null;
  }
}

export function displayRestaurantName(
  project: { restaurant_name?: string | null; source_url?: string | null },
  fallback = "Your restaurant",
): string {
  if (!isBlankRestaurantName(project.restaurant_name)) {
    return project.restaurant_name!.trim();
  }
  return nameFromSourceUrl(project.source_url) || fallback;
}

export function friendlyStatusCopy(status: string): string {
  const copy: Record<string, string> = {
    draft: "Not built yet",
    generating: "Building the new site",
    generated: "Preview ready to review",
    preview: "Preview ready to review",
    customer_review: "Waiting on the restaurant to review the preview",
    appointment_scheduled: "Meeting requested",
    admin_review: "Meeting confirmed — review the preview",
    approved: isBetaActive()
      ? "Approved — finish Stripe, GitHub, and domain"
      : "Preview approved — waiting on the $250 payment",
    payment_pending: isBetaActive()
      ? "Approved — finish setup"
      : "Waiting for the $250 cash payment",
    awaiting_payment: isBetaActive()
      ? "Approved — finish setup"
      : "Waiting for the $250 cash payment",
    payment_verified: "Payment received — finishing setup",
    paid: "Payment received — finishing setup",
    setup: "Connecting Stripe, GitHub, and the domain",
    live: "Live on their domain",
    deployed: "Live on their domain",
    changes_requested: "Changes requested",
    rejected: "Not approved",
    archived: "Archived",
  };
  return copy[status] || status;
}
