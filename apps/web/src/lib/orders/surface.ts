import fs from "node:fs";
import path from "node:path";
import {
  contentTypeFor,
  persistProjectPreview,
  persistentPreviewDir,
  previewSourceDir,
  syncPreviewToStorage,
  walkFiles,
  allowedPreviewRel,
} from "@/lib/previews/persist";
import { distDir } from "@/lib/engine/jobs";
import { createAdminClient } from "@/lib/supabase/admin";
import { restaurantCheckoutUrl } from "@/lib/stripe/restaurant";
import { CART_JS } from "@/ordering/cart-script";
import {
  locationsAttr,
  syncProjectLocations,
  writeLocationsJsonToPreview,
  type LocationRecord,
} from "@/lib/orders/locations";

export function patchOrderingHtml(
  html: string,
  opts: { checkoutUrl: string; locationsAttr: string },
) {
  const safeUrl = opts.checkoutUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  let out = html;
  const setAttr = (attr: string, value: string) => {
    const re = new RegExp(`data-${attr}="[^"]*"`, "g");
    if (out.includes(`data-${attr}="`)) {
      out = out.replace(re, `data-${attr}="${value}"`);
    } else {
      out = out.replace(/<body\b([^>]*)>/i, `<body$1 data-${attr}="${value}">`);
    }
  };
  setAttr("checkout-url", safeUrl);
  setAttr("checkout-mode", "stripe");
  setAttr("locations", opts.locationsAttr);
  out = out.replace(/https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]+/g, opts.checkoutUrl);
  out = out.replace(/>Send Order Request<\/a>/g, ">Continue to Secure Checkout</a>");
  if (!/data-cart-location/.test(out) && /cart-checkout/.test(out)) {
    const fields = `<div class="cart-location" data-cart-location hidden>
                  <label for="cart-location-select">Pickup location</label>
                  <select id="cart-location-select" data-cart-location-select></select>
                </div>
                <div class="cart-guest" data-cart-guest hidden>
                  <label>Name <input type="text" data-cart-name autocomplete="name" /></label>
                  <label>Phone <input type="tel" data-cart-phone autocomplete="tel" /></label>
                </div>
                <p class="cart-checkout-error" data-cart-error hidden></p>
                <p class="cart-unavailable" data-cart-unavailable hidden>Online ordering is not set up yet.</p>
`;
    out = out.replace(
      /<a href="[^"]*" class="[^"]*cart-checkout[^"]*"/,
      `${fields}<a href="${opts.checkoutUrl.replace(/"/g, "&quot;")}" class="btn btn-primary cart-checkout"`,
    );
  }
  return out;
}

function copyCartScript(dir: string) {
  if (!fs.existsSync(dir)) return;
  fs.writeFileSync(path.join(dir, "cart.js"), CART_JS);
}

function patchHtmlDir(dir: string, checkoutUrl: string, locAttr: string) {
  if (!fs.existsSync(dir)) return;
  copyCartScript(dir);
  for (const rel of walkFiles(dir)) {
    if (!rel.endsWith(".html")) continue;
    const full = path.join(dir, ...rel.split("/"));
    const next = patchOrderingHtml(fs.readFileSync(full, "utf8"), {
      checkoutUrl,
      locationsAttr: locAttr,
    });
    fs.writeFileSync(full, next);
  }
}

async function patchStoredPreview(
  projectId: string,
  checkoutUrl: string,
  locAttr: string,
  locations: LocationRecord[],
) {
  const admin = createAdminClient();
  const listed = await admin.storage
    .from("site-artifacts")
    .list(`${projectId}/preview`, { limit: 100 });
  const files = listed.data || [];
  for (const entry of files) {
    if (!entry.name.endsWith(".html")) continue;
    const rel = entry.name;
    if (!allowedPreviewRel(rel)) continue;
    const down = await admin.storage
      .from("site-artifacts")
      .download(`${projectId}/preview/${rel}`);
    if (down.error || !down.data) continue;
    const html = await down.data.text();
    const next = patchOrderingHtml(html, {
      checkoutUrl,
      locationsAttr: locAttr,
    });
    await admin.storage.from("site-artifacts").upload(
      `${projectId}/preview/${rel}`,
      Buffer.from(next, "utf8"),
      { upsert: true, contentType: contentTypeFor(rel) },
    );
  }
  await admin.storage.from("site-artifacts").upload(
    `${projectId}/preview/cart.js`,
    Buffer.from(CART_JS),
    { upsert: true, contentType: contentTypeFor("cart.js") },
  );
  await admin.storage.from("site-artifacts").upload(
    `${projectId}/preview/locations.json`,
    Buffer.from(JSON.stringify({ locations }, null, 2)),
    { upsert: true, contentType: contentTypeFor("locations.json") },
  );
}

export async function publishRestaurantOrdering(opts: {
  projectId: string;
  ownerId: string;
  jobId?: string | null;
}): Promise<{ checkoutUrl: string; locations: LocationRecord[] } | null> {
  const checkoutUrl = restaurantCheckoutUrl(opts.projectId);
  const locations = await syncProjectLocations({
    projectId: opts.projectId,
    ownerId: opts.ownerId,
    jobId: opts.jobId,
  });
  const locAttr = locationsAttr(locations);
  const locationsJson = JSON.stringify({ locations }, null, 2);

  if (opts.jobId) {
    const dist = distDir(opts.jobId);
    patchHtmlDir(dist, checkoutUrl, locAttr);
    if (fs.existsSync(dist)) {
      fs.writeFileSync(path.join(dist, "locations.json"), locationsJson);
    }
    persistProjectPreview(opts.projectId, opts.jobId);
  }
  const persistDir = persistentPreviewDir(opts.projectId);
  if (fs.existsSync(persistDir)) {
    patchHtmlDir(persistDir, checkoutUrl, locAttr);
    writeLocationsJsonToPreview(opts.projectId, locations);
  } else if (opts.jobId && previewSourceDir(opts.projectId, opts.jobId)) {
    patchHtmlDir(previewSourceDir(opts.projectId, opts.jobId)!, checkoutUrl, locAttr);
  }

  try {
    await syncPreviewToStorage(opts.projectId, opts.jobId);
  } catch {
    // Storage may still be patched below from the live HTML.
  }
  await patchStoredPreview(opts.projectId, checkoutUrl, locAttr, locations);
  return { checkoutUrl, locations };
}
