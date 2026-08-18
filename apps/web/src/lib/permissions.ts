export type ProjectRole = "owner" | "manager" | "staff";

type Capability =
  | "view_orders"
  | "update_orders"
  | "view_revenue"
  | "view_analytics"
  | "manage_site"
  | "manage_team"
  | "manage_billing"
  | "manage_security";

const MATRIX: Record<ProjectRole, Capability[]> = {
  owner: [
    "view_orders",
    "update_orders",
    "view_revenue",
    "view_analytics",
    "manage_site",
    "manage_team",
    "manage_billing",
    "manage_security",
  ],
  manager: ["view_orders", "update_orders", "view_analytics", "manage_site"],
  staff: ["view_orders", "update_orders"],
};

export function can(role: ProjectRole | null, capability: Capability): boolean {
  if (!role) return false;
  return MATRIX[role].includes(capability);
}

export const ROLE_LABEL: Record<ProjectRole, string> = {
  owner: "Owner",
  manager: "Manager",
  staff: "Staff",
};

export const ROLE_BLURB: Record<ProjectRole, string> = {
  owner: "Full access — revenue, billing, team, site, and security.",
  manager: "Orders, analytics, and the site. No billing or team changes.",
  staff: "Order queue only.",
};
