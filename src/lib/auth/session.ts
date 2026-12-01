import { auth } from "./config";
import { AppError } from "@/lib/api/response";
import { assertPermission, type Permission } from "./rbac";
import type { SessionUser } from "@/types";
import type { UserRole } from "@/constants";

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user) return null;

  const u = session.user as unknown as Partial<SessionUser>;
  if (!u.id || !u.email) return null;

  return {
    id: u.id,
    email: u.email,
    name: u.name || u.email,
    image: u.image,
    role: (u.role as UserRole) || "VIEWER",
    organizationIds: Array.isArray(u.organizationIds) ? u.organizationIds : [],
    githubUserId: u.githubUserId,
    githubUsername: u.githubUsername,
    status: u.status || "ACTIVE",
  };
}

export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication is required");
  }
  if (user.status !== "ACTIVE") {
    throw new AppError(403, "ACCOUNT_INACTIVE", "User account is suspended or not activated");
  }
  return user;
}

export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await requireSessionUser();
  assertPermission(user, permission);
  return user;
}

