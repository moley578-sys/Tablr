#!/usr/bin/env node
"use strict";

/**
 * Beta workflow unit checks (no live Supabase/engine required).
 * Run: node apps/web/scripts/test-beta-flow.js
 */

const assert = require("assert");
const path = require("path");

// Resolve pricing + status from compiled TS sources via dynamic import is awkward;
// duplicate minimal checks against the exported constants pattern.

const pricingPath = path.join(__dirname, "..", "src", "lib", "pricing.ts");
const fs = require("fs");
const pricingSrc = fs.readFileSync(pricingPath, "utf8");

assert.match(pricingSrc, /INITIAL_BUILD_CENTS = 25000/);
assert.match(pricingSrc, /BETA_CUSTOMER_LIMIT = 5/);

const statusPath = path.join(__dirname, "..", "src", "lib", "projects", "status.ts");
const statusSrc = fs.readFileSync(statusPath, "utf8");
assert.match(statusSrc, /generated/);
assert.match(statusSrc, /payment_verified/);
assert.match(statusSrc, /isSetupUnlocked/);

const configPath = path.join(__dirname, "..", "src", "lib", "beta", "config.ts");
const configSrc = fs.readFileSync(configPath, "utf8");
assert.match(configSrc, /APPOINTMENT_EARLIEST_HOUR = 13/);
assert.match(configSrc, /APPOINTMENT_BOOKING_DAYS = 3/);
assert.match(configSrc, /Grand Rapids/);
assert.match(configSrc, /function isBetaActive/);
assert.match(configSrc, /TABLR_BETA/);

const reviewPath = path.join(
  __dirname,
  "..",
  "src",
  "app",
  "api",
  "admin",
  "projects",
  "[id]",
  "review",
  "route.ts",
);
const reviewSrc = fs.readFileSync(reviewPath, "utf8");
assert.match(reviewSrc, /betaApprovalCountsAsPaid/);
assert.match(reviewSrc, /markBuildPaidAndUnlock/);

const purchasePath = path.join(
  __dirname,
  "..",
  "src",
  "app",
  "api",
  "projects",
  "[id]",
  "purchase",
  "route.ts",
);
const purchaseSrc = fs.readFileSync(purchasePath, "utf8");
assert.match(purchaseSrc, /payment_method: "cash"/);
assert.match(purchaseSrc, /betaApprovalCountsAsPaid/);
assert.doesNotMatch(purchaseSrc, /STRIPE_PAYMENT_LINK/);

const verifyPath = path.join(
  __dirname,
  "..",
  "src",
  "app",
  "api",
  "admin",
  "projects",
  "[id]",
  "verify-payment",
  "route.ts",
);
const verifySrc = fs.readFileSync(verifyPath, "utf8");
assert.match(verifySrc, /markBuildPaidAndUnlock/);
assert.match(verifySrc, /cash_verified/);

const servePath = path.join(__dirname, "..", "src", "lib", "previews", "serve.ts");
const persistPath = path.join(__dirname, "..", "src", "lib", "previews", "persist.ts");
const serveSrc = fs.readFileSync(servePath, "utf8");
const persistSrc = fs.readFileSync(persistPath, "utf8");
assert.match(serveSrc, /previewStatus === "archived"/);
assert.match(serveSrc, /isPlatformAdmin/);
assert.doesNotMatch(serveSrc, /owner_id|email|github_repository|stripe/);
assert.match(persistSrc, /previewHtmlBelongsToProject/);
assert.match(persistSrc, /BLOCKED/);
assert.match(persistSrc, /includes\("\.\."\)/);
assert.match(serveSrc, /restaurant_name/);
assert.match(serveSrc, /mismatchPreviewResponse/);

console.log("beta flow static checks: ok");
