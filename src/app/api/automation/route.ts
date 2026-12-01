import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope, assertPermission, buildTenantQuery } from "@/lib/auth/rbac";
import { automationRuleSchema } from "@/lib/validation/schemas";
import { AutomationRuleModel, SystemSettingsModel } from "@/models";
import { ensureUniversalDefaultRules } from "@/modules/automation/defaults.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const killSwitchSchema = z.object({
  emergencyKillSwitch: z.boolean(),
  reason: z.string().max(500).optional(),
});

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("automation:view");
    await connectDatabase();

    const tenantFilter = buildTenantQuery(user, req.nextUrl.searchParams.get("organizationId"));
    const query =
      user.role === "SUPER_ADMIN"
        ? tenantFilter
        : { $or: [{ scope: "GLOBAL" }, tenantFilter] };

    const [rules, settings] = await Promise.all([
      AutomationRuleModel.find(query)
        .sort({ scope: 1, updatedAt: -1 })
        .populate("organizationId", "name slug")
        .populate("repositoryId", "name fullName")
        .lean(),
      SystemSettingsModel.findOne({ key: "global" }).lean(),
    ]);

    return apiSuccess(
      {
        rules,
        emergencyKillSwitch: settings?.emergencyKillSwitch ?? false,
        emergencyKillSwitchReason: settings?.emergencyKillSwitchReason ?? "",
      },
      200,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("automation:manage");
    await connectDatabase();

    const body = await req.json();
    if (body?.action === "ensure_defaults") {
      assertPermission(user, "platform:manage");
      const seeded = await ensureUniversalDefaultRules();
      await recordAuditLog({
        actor: user,
        action: "AUTOMATION_UNIVERSAL_DEFAULTS_ENSURED",
        resourceType: "AutomationRule",
        changes: seeded,
        outcome: "SUCCESS",
        correlationId,
      });
      return apiSuccess(seeded, 200, { correlationId });
    }

    const ruleId = typeof body._id === "string" && body._id.trim() ? body._id.trim() : undefined;
    const parsed = automationRuleSchema.parse(body);

    if (parsed.scope === "GLOBAL") {
      assertPermission(user, "platform:manage");
    } else if (parsed.organizationId) {
      assertOrganizationScope(user, parsed.organizationId);
    }

    if (parsed.automationMode === "AUTOMATIC_MERGE" || parsed.autoMergeApprovedByAdmin) {
      assertPermission(user, "automation:approve_auto_merge");
    }

    const sanitizedRefs = {
      organizationId:
        parsed.scope !== "GLOBAL" &&
        parsed.organizationId &&
        mongoose.Types.ObjectId.isValid(parsed.organizationId)
          ? parsed.organizationId
          : undefined,
      repositoryId:
        parsed.scope === "REPOSITORY" &&
        parsed.repositoryId &&
        mongoose.Types.ObjectId.isValid(parsed.repositoryId)
          ? parsed.repositoryId
          : undefined,
    };

    let rule;
    if (ruleId) {
      if (!mongoose.Types.ObjectId.isValid(ruleId)) {
        throw new AppError(400, "INVALID_ID", "Invalid automation rule ID");
      }
      const existing = await AutomationRuleModel.findById(ruleId);
      if (!existing) throw new AppError(404, "NOT_FOUND", "Automation rule not found");
      if (existing.organizationId) {
        assertOrganizationScope(user, existing.organizationId);
      }

      rule = await AutomationRuleModel.findByIdAndUpdate(
        ruleId,
        {
          $set: {
            ...parsed,
            ...sanitizedRefs,
            updatedBy: user.id,
            ...(parsed.autoMergeApprovedByAdmin
              ? { autoMergeApprovedBy: user.id, autoMergeApprovedAt: new Date() }
              : {}),
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after" }
      );
    } else {
      rule = await AutomationRuleModel.create({
        ...parsed,
        ...sanitizedRefs,
        updatedBy: user.id,
        ...(parsed.autoMergeApprovedByAdmin
          ? { autoMergeApprovedBy: user.id, autoMergeApprovedAt: new Date() }
          : {}),
      });
    }

    await recordAuditLog({
      actor: user,
      organizationId: sanitizedRefs.organizationId,
      action: ruleId ? "AUTOMATION_RULE_UPDATED" : "AUTOMATION_RULE_CREATED",
      resourceType: "AutomationRule",
      resourceId: rule?._id?.toString(),
      changes: {
        name: parsed.name,
        scope: parsed.scope,
        enabled: parsed.enabled,
        automationMode: parsed.automationMode,
        autoMergeApprovedByAdmin: parsed.autoMergeApprovedByAdmin,
      },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ rule }, ruleId ? 200 : 201, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("platform:emergency_stop");
    await connectDatabase();
    const parsed = killSwitchSchema.parse(await req.json());

    const settings = await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      {
        $set: {
          emergencyKillSwitch: parsed.emergencyKillSwitch,
          emergencyKillSwitchReason: parsed.reason || "",
          emergencyKillSwitchActivatedAt: parsed.emergencyKillSwitch ? new Date() : undefined,
          emergencyKillSwitchActivatedBy: parsed.emergencyKillSwitch ? user.id : undefined,
          updatedBy: user.id,
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      action: parsed.emergencyKillSwitch
        ? "EMERGENCY_KILL_SWITCH_ACTIVATED"
        : "EMERGENCY_KILL_SWITCH_DEACTIVATED",
      resourceType: "SystemSettings",
      resourceId: "global",
      changes: { reason: parsed.reason },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ settings }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function DELETE(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("automation:manage");
    await connectDatabase();

    const id = req.nextUrl.searchParams.get("id");
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Valid rule id query parameter is required");
    }

    const existing = await AutomationRuleModel.findById(id);
    if (!existing) throw new AppError(404, "NOT_FOUND", "Automation rule not found");

    if (existing.scope === "GLOBAL") {
      assertPermission(user, "platform:manage");
    } else if (existing.organizationId) {
      assertOrganizationScope(user, existing.organizationId);
    }

    await AutomationRuleModel.deleteOne({ _id: existing._id });

    await recordAuditLog({
      actor: user,
      organizationId: existing.organizationId,
      action: "AUTOMATION_RULE_DELETED",
      resourceType: "AutomationRule",
      resourceId: id,
      changes: { name: existing.name, scope: existing.scope },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ deleted: true, id }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
