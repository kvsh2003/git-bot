import { describe, it, expect } from "vitest";
import {
  assertOrganizationScope,
  assertPermission,
  buildTenantQuery,
  hasPermission,
} from "@/lib/auth/rbac";
import type { SessionUser } from "@/types";

const ORG_A = "507f1f77bcf86cd799439011";
const ORG_B = "507f1f77bcf86cd799439022";

const makeUser = (overrides: Partial<SessionUser>): SessionUser => ({
  id: "507f1f77bcf86cd799439099",
  email: "staff@kaishi.dev",
  name: "Staff User",
  role: "VIEWER",
  organizationIds: [ORG_A],
  status: "ACTIVE",
  ...overrides,
});

describe("RBAC & Multi-Tenant Isolation", () => {
  it("prevents viewers and developers from merging or toggling kill switch", () => {
    expect(hasPermission("VIEWER", "pull_requests:merge")).toBe(false);
    expect(hasPermission("DEVELOPER", "pull_requests:merge")).toBe(false);
    expect(hasPermission("DEVELOPER", "pull_requests:recheck")).toBe(true);
    expect(hasPermission("ADMIN", "platform:emergency_stop")).toBe(false);
    expect(hasPermission("SUPER_ADMIN", "platform:emergency_stop")).toBe(true);
  });

  it("blocks suspended users even if role has permission", () => {
    const suspendedAdmin = makeUser({ role: "SUPER_ADMIN", status: "SUSPENDED" });
    expect(() => assertPermission(suspendedAdmin, "repositories:view")).toThrow(
      "User account is not active"
    );
  });

  it("blocks cross-organization access for non-super-admins", () => {
    const orgAAdmin = makeUser({ role: "ADMIN", organizationIds: [ORG_A] });
    expect(() => assertOrganizationScope(orgAAdmin, ORG_A)).not.toThrow();
    expect(() => assertOrganizationScope(orgAAdmin, ORG_B)).toThrow(
      "You do not have access to this organization resource"
    );
  });

  it("rejects explicit cross-tenant query parameter", () => {
    const orgADev = makeUser({ role: "DEVELOPER", organizationIds: [ORG_A] });
    expect(() => buildTenantQuery(orgADev, ORG_B)).toThrow(
      "Requested organization is outside your authorized scope"
    );
  });

  it("allows Super Admin cross-organization visibility", () => {
    const superAdmin = makeUser({ role: "SUPER_ADMIN", organizationIds: [] });
    expect(() => assertOrganizationScope(superAdmin, ORG_B)).not.toThrow();
    expect(buildTenantQuery(superAdmin)).toEqual({});
  });
});

