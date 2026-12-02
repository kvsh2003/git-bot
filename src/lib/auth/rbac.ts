import mongoose from "mongoose";
import { ROLE_HIERARCHY, type UserRole } from "@/constants";
import type { SessionUser } from "@/types";
import { AppError } from "@/lib/errors";

export type Permission =
  | "platform:manage"
  | "platform:emergency_stop"
  | "users:manage"
  | "integrations:manage"
  | "integrations:test"
  | "organizations:view"
  | "organizations:manage"
  | "repositories:view"
  | "repositories:manage"
  | "repositories:sync"
  | "pull_requests:view"
  | "pull_requests:recheck"
  | "pull_requests:merge"
  | "conflicts:view"
  | "conflicts:recheck"
  | "reviews:view"
  | "security:view"
  | "security:remediate"
  | "automation:view"
  | "automation:manage"
  | "automation:approve_auto_merge"
  | "developers:view"
  | "developers:manage"
  | "notifications:view"
  | "notifications:manage"
  | "jobs:view"
  | "jobs:manage"
  | "analytics:view"
  | "audit_logs:view"
  | "settings:view"
  | "settings:manage";

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  SUPER_ADMIN: [
    "platform:manage",
    "platform:emergency_stop",
    "users:manage",
    "integrations:manage",
    "integrations:test",
    "organizations:view",
    "organizations:manage",
    "repositories:view",
    "repositories:manage",
    "repositories:sync",
    "pull_requests:view",
    "pull_requests:recheck",
    "pull_requests:merge",
    "conflicts:view",
    "conflicts:recheck",
    "reviews:view",
    "security:view",
    "security:remediate",
    "automation:view",
    "automation:manage",
    "automation:approve_auto_merge",
    "developers:view",
    "developers:manage",
    "notifications:view",
    "notifications:manage",
    "jobs:view",
    "jobs:manage",
    "analytics:view",
    "audit_logs:view",
    "settings:view",
    "settings:manage",
  ],
  ADMIN: [
    "integrations:test",
    "organizations:view",
    "organizations:manage",
    "repositories:view",
    "repositories:manage",
    "repositories:sync",
    "pull_requests:view",
    "pull_requests:recheck",
    "pull_requests:merge",
    "conflicts:view",
    "conflicts:recheck",
    "reviews:view",
    "security:view",
    "security:remediate",
    "automation:view",
    "automation:manage",
    "automation:approve_auto_merge",
    "developers:view",
    "developers:manage",
    "notifications:view",
    "notifications:manage",
    "jobs:view",
    "jobs:manage",
    "analytics:view",
    "audit_logs:view",
    "settings:view",
  ],
  DEVOPS_MANAGER: [
    "organizations:view",
    "repositories:view",
    "repositories:sync",
    "pull_requests:view",
    "pull_requests:recheck",
    "conflicts:view",
    "conflicts:recheck",
    "reviews:view",
    "security:view",
    "automation:view",
    "automation:manage",
    "developers:view",
    "notifications:view",
    "jobs:view",
    "analytics:view",
    "settings:view",
  ],
  DEVELOPER: [
    "organizations:view",
    "repositories:view",
    "pull_requests:view",
    "pull_requests:recheck",
    "conflicts:view",
    "conflicts:recheck",
    "reviews:view",
    "security:view",
    "notifications:view",
    "analytics:view",
    "settings:view",
  ],
  VIEWER: [
    "organizations:view",
    "repositories:view",
    "pull_requests:view",
    "conflicts:view",
    "reviews:view",
    "security:view",
    "notifications:view",
    "analytics:view",
    "settings:view",
  ],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function hasMinimumRole(role: UserRole, minRole: UserRole): boolean {
  return ROLE_HIERARCHY[role] >= ROLE_HIERARCHY[minRole];
}

export function canAccessOrganization(
  user: SessionUser,
  organizationId: string | mongoose.Types.ObjectId | undefined | null
): boolean {
  if (user.role === "SUPER_ADMIN") return true;
  if (!organizationId) return false;
  const target = organizationId.toString();
  return user.organizationIds.includes(target);
}

export function assertPermission(user: SessionUser, permission: Permission): void {
  if (user.status !== "ACTIVE") {
    throw new AppError(403, "ACCOUNT_INACTIVE", "User account is not active");
  }
  if (!hasPermission(user.role, permission)) {
    throw new AppError(
      403,
      "FORBIDDEN",
      `Insufficient role permissions for ${permission}`
    );
  }
}

export function assertOrganizationScope(
  user: SessionUser,
  organizationId: string | mongoose.Types.ObjectId | undefined | null
): void {
  if (!canAccessOrganization(user, organizationId)) {
    throw new AppError(
      403,
      "CROSS_TENANT_ACCESS_DENIED",
      "You do not have access to this organization resource"
    );
  }
}

export function buildTenantQuery(
  user: SessionUser,
  explicitOrgId?: string | null
): Record<string, unknown> {
  if (user.role === "SUPER_ADMIN") {
    if (explicitOrgId && mongoose.Types.ObjectId.isValid(explicitOrgId)) {
      return { organizationId: new mongoose.Types.ObjectId(explicitOrgId) };
    }
    return {};
  }

  const allowedIds = user.organizationIds.filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );

  if (explicitOrgId) {
    if (!allowedIds.includes(explicitOrgId)) {
      throw new AppError(
        403,
        "CROSS_TENANT_ACCESS_DENIED",
        "Requested organization is outside your authorized scope"
      );
    }
    return { organizationId: new mongoose.Types.ObjectId(explicitOrgId) };
  }

  return {
    organizationId: {
      $in: allowedIds.map((id) => new mongoose.Types.ObjectId(id)),
    },
  };
}

