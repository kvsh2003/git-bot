import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { systemSettingsUpdateSchema, userInviteSchema } from "@/lib/validation/schemas";
import { SystemSettingsModel, UserModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("settings:view");
    await connectDatabase();

    const [settings, users] = await Promise.all([
      SystemSettingsModel.findOneAndUpdate(
        { key: "global" },
        { $setOnInsert: { key: "global" } },
        { upsert: true, returnDocument: "after" }
      ).lean(),
      user.role === "SUPER_ADMIN"
        ? UserModel.find({}).sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
    ]);

    return apiSuccess({ settings, users, currentUser: user }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("settings:manage");
    await connectDatabase();
    const parsed = systemSettingsUpdateSchema.parse(await req.json());

    const updated = await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      { $set: { ...parsed, updatedBy: user.id } },
      { upsert: true, returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      action: "SYSTEM_SETTINGS_UPDATED",
      resourceType: "SystemSettings",
      resourceId: "global",
      changes: parsed as Record<string, unknown>,
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ settings: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("users:manage");
    await connectDatabase();
    const parsed = userInviteSchema.parse(await req.json());

    const existing = await UserModel.findOne({ email: parsed.email.toLowerCase() });
    if (existing) {
      throw new AppError(409, "USER_EXISTS", "A user with this email already exists");
    }

    const passwordHash = parsed.password ? await bcrypt.hash(parsed.password, 12) : undefined;

    const invited = await UserModel.create({
      email: parsed.email.toLowerCase(),
      name: parsed.name,
      role: parsed.role,
      githubUsername: parsed.githubUsername || undefined,
      organizationIds: parsed.organizationIds,
      passwordHash,
      status: passwordHash ? "ACTIVE" : "INVITED",
      invitedBy: user.id,
    });

    await recordAuditLog({
      actor: user,
      action: "STAFF_USER_INVITED",
      resourceType: "User",
      resourceId: invited._id.toString(),
      changes: { email: invited.email, role: invited.role },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess(
      {
        user: {
          id: invited._id.toString(),
          email: invited.email,
          name: invited.name,
          role: invited.role,
          status: invited.status,
        },
      },
      201,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

