import { auth } from "./config";
import { connectDatabase } from "@/lib/database/connection";
import { UserModel } from "@/models/User";
import { AppError } from "@/lib/api/response";
import { assertPermission, type Permission } from "./rbac";
import type { SessionUser } from "@/types";
import type { UserRole } from "@/constants";

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user) return null;

  const u = session.user as unknown as Partial<SessionUser>;
  if (!u.id || !u.email) return null;

  let role = (u.role as UserRole) || "VIEWER";
  let organizationIds = Array.isArray(u.organizationIds) ? u.organizationIds : [];
  let status = u.status || "ACTIVE";
  let githubUserId = u.githubUserId;
  let githubUsername = u.githubUsername;

  // Hydrate live organizationIds & role from MongoDB so newly connected/synced workspaces appear immediately
  try {
    await connectDatabase();
    const dbUser = await UserModel.findById(u.id, {
      role: 1,
      organizationIds: 1,
      status: 1,
      githubUserId: 1,
      githubUsername: 1,
    }).lean();
    if (dbUser) {
      role = dbUser.role;
      organizationIds = (dbUser.organizationIds || []).map((id) => id.toString());
      status = dbUser.status;
      githubUserId = dbUser.githubUserId ?? githubUserId;
      githubUsername = dbUser.githubUsername ?? githubUsername;
    }
  } catch {
    // Keep JWT claims as fallback if DB lookup temporarily fails
  }

  return {
    id: u.id,
    email: u.email,
    name: u.name || u.email,
    image: u.image,
    role,
    organizationIds,
    githubUserId,
    githubUsername,
    status,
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

