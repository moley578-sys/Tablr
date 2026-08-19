#!/usr/bin/env node
"use strict";

/**
 * Team invite accept — project_id must not collide with RETURNS TABLE names.
 * Run: node apps/web/scripts/test-invites.js
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const webRoot = path.join(__dirname, "..");
const repoRoot = path.join(webRoot, "..", "..");
const original = fs.readFileSync(
  path.join(repoRoot, "supabase", "migrations", "20260817000400_one_time_invites.sql"),
  "utf8",
);
const fix = fs.readFileSync(
  path.join(repoRoot, "supabase", "migrations", "20260818000200_fix_consume_team_invite.sql"),
  "utf8",
);
const invitePage = fs.readFileSync(
  path.join(webRoot, "src", "app", "invite", "[token]", "page.tsx"),
  "utf8",
);

assert.match(original, /create or replace function public.consume_team_invite/);
assert.match(original, /returns table \(project_id uuid, role text\)/);
assert.match(original, /return query select v_invite.project_id, v_invite.role/);

assert.match(fix, /drop function if exists public.consume_team_invite\(text\)/);
assert.match(fix, /returns table \(accepted_project_id uuid, accepted_role text\)/);
assert.match(fix, /accepted_project_id := v_invite.project_id/);
assert.match(fix, /accepted_role := v_invite.role/);
assert.match(fix, /return next/);
assert.doesNotMatch(fix, /return query select v_invite.project_id/);
assert.match(fix, /v_invite.role/);

assert.match(invitePage, /consume_team_invite/);
assert.match(invitePage, /preview_team_invite/);
assert.doesNotMatch(invitePage, /accepted_project_id/);

console.log("invite checks: ok");
