import { NextRequest } from "next/server";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { USER_ROLES } from "@/constants";
import { UserModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const updateUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(["ACTIVE", "INVITED", "SUSPENDED"]).optional(),
  githubUsername: z.string().trim().max(100).optional(),
  password: z.string().min(12).max(128).optional().or(z.literal("")),
});

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const actor = await requirePermission("users:manage");
    await connectDatabase();

    const parsed = updateUserSchema.parse(await req.json());
    if (!mongoose.Types.ObjectId.isValid(parsed.id)) {
      throw new AppError(400, "INVALID_ID", "Invalid user ID");
    }

    const target = await UserModel.findById(parsed.id);
    if (!target) throw new AppError(404, "NOT_FOUND", "User not found");

    // Prevent locking out the last active SUPER_ADMIN
    const demotingSuperAdmin =
      target.role === "SUPER_ADMIN" &&
      ((parsed.role && parsed.role !== "SUPER_ADMIN") ||
        (parsed.status && parsed.status !== "ACTIVE"));
    if (demotingSuperAdmin) {
      const superAdminCount = await UserModel.countDocuments({
        role: "SUPER_ADMIN",
        status: "ACTIVE",
      });
      if (superAdminCount <= 1) {
        throw new AppError(
          409,
          "LAST_SUPER_ADMIN",
          "Cannot demote or suspend the last active Super Admin"
        );
      }
    }

    const updateSet: Record<string, unknown> = {};
    if (parsed.name !== undefined) updateSet.name = parsed.name;
    if (parsed.role !== undefined) updateSet.role = parsed.role;
    if (parsed.status !== undefined) updateSet.status = parsed.status;
    if (parsed.githubUsername !== undefined) {
      updateSet.githubUsername = parsed.githubUsername || undefined;
    }
    if (parsed.password && parsed.password.length >= 12) {
      updateSet.passwordHash = await bcrypt.hash(parsed.password, 12);
    }

    const updated = await UserModel.findByIdAndUpdate(
      parsed.id,
      { $set: updateSet },
      { returnDocument: "after" }
    ).lean();

    await recordAuditLog({
      actor,
      action: "STAFF_USER_UPDATED",
      resourceType: "User",
      resourceId: parsed.id,
      changes: {
        name: parsed.name,
        role: parsed.role,
        status: parsed.status,
        githubUsername: parsed.githubUsername,
        passwordReset: Boolean(parsed.password),
      },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ user: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function DELETE(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const actor = await requirePermission("users:manage");
    await connectDatabase();

    const id = req.nextUrl.searchParams.get("id");
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Valid user id query parameter is required");
    }

    if (actor.id === id) {
      throw new AppError(409, "SELF_DELETE_FORBIDDEN", "You cannot delete your own account");
    }

    const target = await UserModel.findById(id);
    if (!target) throw new AppError(404, "NOT_FOUND", "User not found");

    if (target.role === "SUPER_ADMIN") {
      const superAdminCount = await UserModel.countDocuments({
        role: "SUPER_ADMIN",
        status: "ACTIVE",
      });
      if (superAdminCount <= 1) {
        throw new AppError(
          409,
          "LAST_SUPER_ADMIN",
          "Cannot delete the last active Super Admin"
        );
      }
    }

    await UserModel.deleteOne({ _id: target._id });

    await recordAuditLog({
      actor,
      action: "STAFF_USER_DELETED",
      resourceType: "User",
      resourceId: id,
      changes: { email: target.email, role: target.role },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ deleted: true, id }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

