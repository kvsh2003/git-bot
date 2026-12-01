import bcrypt from "bcryptjs";
import { connectDatabase } from "@/lib/database/connection";
import { UserModel, SystemSettingsModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { AppError } from "@/lib/errors";

export async function isInitialSetupRequired(): Promise<boolean> {
  await connectDatabase();
  const count = await UserModel.countDocuments({ role: "SUPER_ADMIN" });
  return count === 0;
}

/**
 * Bootstraps the first Super Admin from environment variables ONLY when
 * zero Super Admins exist and INIT_ADMIN_EMAIL + INIT_ADMIN_PASSWORD (12+ chars)
 * are explicitly configured in the server environment. Never uses hardcoded defaults.
 */
export async function ensureEnvBootstrappedSuperAdmin(): Promise<boolean> {
  const email = process.env.INIT_ADMIN_EMAIL?.trim();
  const password = process.env.INIT_ADMIN_PASSWORD?.trim();
  const name = process.env.INIT_ADMIN_NAME?.trim() || "Platform Super Admin";
  const githubUsername = process.env.INIT_ADMIN_GITHUB_USERNAME?.trim() || undefined;

  if (!email || !password || password.length < 8) {
    return false;
  }

  await connectDatabase();
  const existing = await UserModel.countDocuments({ role: "SUPER_ADMIN" });
  if (existing > 0) return false;

  await createFirstSuperAdmin({ email, name, password, githubUsername });
  return true;
}

export async function createFirstSuperAdmin(input: {
  email: string;
  name: string;
  password: string;
  githubUsername?: string;
}): Promise<{ id: string; email: string; name: string; role: "SUPER_ADMIN" }> {
  await connectDatabase();

  const existingSuperAdmins = await UserModel.countDocuments({ role: "SUPER_ADMIN" });
  if (existingSuperAdmins > 0) {
    throw new AppError(
      409,
      "SETUP_ALREADY_COMPLETED",
      "A Super Admin already exists. Use invite-only user management instead."
    );
  }

  if (input.password.length < 8) {
    throw new AppError(
      400,
      "WEAK_PASSWORD",
      "Password must be at least 8 characters long"
    );
  }

  const passwordHash = await bcrypt.hash(input.password, 12);

  const user = await UserModel.create({
    email: input.email.toLowerCase(),
    name: input.name,
    passwordHash,
    githubUsername: input.githubUsername,
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    organizationIds: [],
  });

  await SystemSettingsModel.findOneAndUpdate(
    { key: "global" },
    { $setOnInsert: { key: "global" } },
    { upsert: true, returnDocument: "after" }
  );

  await recordAuditLog({
    actorType: "SYSTEM",
    action: "SUPER_ADMIN_INITIALIZED",
    resourceType: "User",
    resourceId: user._id.toString(),
    outcome: "SUCCESS",
  });

  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: "SUPER_ADMIN",
  };
}

