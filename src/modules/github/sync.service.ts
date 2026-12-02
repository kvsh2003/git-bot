import { connectDatabase } from "@/lib/database/connection";
import {
  getGitHubAppAsync,
  getInstallationOctokit,
  isGitHubAppConfiguredAsync,
} from "@/lib/github/app";
import {
  GitHubInstallationModel,
  OrganizationModel,
  RepositoryModel,
  UserModel,
} from "@/models";
import { sanitizeRegexInput } from "@/utils/format";
import { recordActivityLog, recordAuditLog } from "@/modules/audit/audit.service";
import { ensureUniversalDefaultRules } from "@/modules/automation/defaults.service";
import { logger } from "@/lib/logger";

export function detectTechnologyStack(language?: string | null): string {
  if (!language) return "Unknown";
  const normalized = language.toLowerCase();
  if (normalized === "typescript" || normalized === "javascript") return "Node.js / TypeScript";
  if (normalized === "python") return "Python";
  if (normalized === "php") return "Laravel / PHP";
  if (normalized === "java" || normalized === "kotlin") return "Java / JVM";
  if (normalized === "go") return "Go";
  if (normalized === "rust") return "Rust";
  return language;
}

async function linkOrganizationToMatchingUsers(
  organizationId: unknown,
  githubAccountId: number,
  githubLogin: string
): Promise<void> {
  const loginRegex = new RegExp(`^${sanitizeRegexInput(githubLogin)}$`, "i");
  await UserModel.updateMany(
    {
      $or: [
        { githubUserId: String(githubAccountId) },
        { githubUsername: loginRegex },
      ],
    },
    { $addToSet: { organizationIds: organizationId } }
  ).catch(() => {});
}

export async function syncAllInstallations(): Promise<{
  installationsSynced: number;
  repositoriesSynced: number;
  errors: string[];
}> {
  await connectDatabase();
  await ensureUniversalDefaultRules().catch(() => {});
  if (!(await isGitHubAppConfiguredAsync())) {
    return {
      installationsSynced: 0,
      repositoriesSynced: 0,
      errors: ["GitHub App is not configured"],
    };
  }

  const app = await getGitHubAppAsync();
  const { data: installations } = await app.octokit.request("GET /app/installations", {
    per_page: 100,
  });

  let installationsSynced = 0;
  let repositoriesSynced = 0;
  const errors: string[] = [];

  const seenInstallationIds = new Set<number>();

  for (const inst of installations) {
    seenInstallationIds.add(inst.id);
    try {
      const account = inst.account as {
        id: number;
        login?: string;
        name?: string;
        type?: string;
        avatar_url?: string;
      } | null;

      if (!account || !account.id) continue;
      const login = account.login || account.name || `account-${account.id}`;
      const accountType = account.type === "User" ? "User" : "Organization";
      const isSuspended = Boolean(inst.suspended_at);

      const org = await OrganizationModel.findOneAndUpdate(
        { githubOrgId: account.id },
        {
          $set: {
            name: account.name || login,
            slug: login.toLowerCase(),
            githubLogin: login,
            accountType,
            avatarUrl: account.avatar_url,
            status: isSuspended ? "SUSPENDED" : "ACTIVE",
            lastSyncedAt: new Date(),
          },
          $addToSet: { installationIds: inst.id },
        },
        { upsert: true, returnDocument: "after" }
      );

      await linkOrganizationToMatchingUsers(org._id, account.id, login);

      await GitHubInstallationModel.findOneAndUpdate(
        { installationId: inst.id },
        {
          $set: {
            organizationId: org._id,
            accountId: account.id,
            accountLogin: login,
            accountType,
            repositorySelection:
              inst.repository_selection === "all" ? "all" : "selected",
            permissions: (inst.permissions as Record<string, string>) || {},
            events: inst.events || [],
            status: isSuspended ? "SUSPENDED" : "ACTIVE",
            suspendedAt: inst.suspended_at ? new Date(inst.suspended_at) : undefined,
            lastSyncedAt: new Date(),
            lastSyncError: undefined,
          },
        },
        { upsert: true, returnDocument: "after" }
      );

      installationsSynced += 1;

      if (!isSuspended) {
        const count = await syncInstallationRepositories(inst.id, org._id.toString());
        repositoriesSynced += count;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Installation ${inst.id}: ${msg}`);
      logger.error({ installationId: inst.id, err: msg }, "Failed syncing GitHub installation");
    }
  }

  // Mark missing installations as deleted
  await GitHubInstallationModel.updateMany(
    { installationId: { $nin: Array.from(seenInstallationIds) }, status: { $ne: "DELETED" } },
    { $set: { status: "DELETED" } }
  );

  return { installationsSynced, repositoriesSynced, errors };
}

export async function syncSingleInstallationById(
  installationId: number,
  linkingUserId?: string
): Promise<{
  organizationId: string;
  accountLogin: string;
  repositoriesSynced: number;
}> {
  await connectDatabase();
  await ensureUniversalDefaultRules().catch(() => {});

  const app = await getGitHubAppAsync();
  const { data: inst } = await app.octokit.request(
    "GET /app/installations/{installation_id}",
    { installation_id: installationId }
  );

  const account = inst.account as {
    id: number;
    login?: string;
    name?: string;
    type?: string;
    avatar_url?: string;
  } | null;

  if (!account || !account.id) {
    throw new Error(`Installation ${installationId} has no account metadata`);
  }

  const login = account.login || account.name || `account-${account.id}`;
  const accountType = account.type === "User" ? "User" : "Organization";
  const isSuspended = Boolean(inst.suspended_at);

  const org = await OrganizationModel.findOneAndUpdate(
    { githubOrgId: account.id },
    {
      $set: {
        name: account.name || login,
        slug: login.toLowerCase(),
        githubLogin: login,
        accountType,
        avatarUrl: account.avatar_url,
        status: isSuspended ? "SUSPENDED" : "ACTIVE",
        lastSyncedAt: new Date(),
      },
      $addToSet: { installationIds: inst.id },
    },
    { upsert: true, returnDocument: "after" }
  );

  await linkOrganizationToMatchingUsers(org._id, account.id, login);
  if (linkingUserId) {
    await UserModel.updateOne(
      { _id: linkingUserId },
      { $addToSet: { organizationIds: org._id } }
    ).catch(() => {});
  }

  await GitHubInstallationModel.findOneAndUpdate(
    { installationId: inst.id },
    {
      $set: {
        organizationId: org._id,
        accountId: account.id,
        accountLogin: login,
        accountType,
        repositorySelection:
          inst.repository_selection === "all" ? "all" : "selected",
        permissions: (inst.permissions as Record<string, string>) || {},
        events: inst.events || [],
        status: isSuspended ? "SUSPENDED" : "ACTIVE",
        suspendedAt: inst.suspended_at ? new Date(inst.suspended_at) : undefined,
        lastSyncedAt: new Date(),
        lastSyncError: undefined,
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  const repositoriesSynced = isSuspended
    ? 0
    : await syncInstallationRepositories(inst.id, org._id.toString());

  return {
    organizationId: org._id.toString(),
    accountLogin: login,
    repositoriesSynced,
  };
}

export async function syncInstallationRepositories(
  installationId: number,
  organizationId?: string
): Promise<number> {
  await connectDatabase();

  const installation = await GitHubInstallationModel.findOne({ installationId });
  if (installation?.status === "SUSPENDED" || installation?.status === "DELETED") {
    logger.warn({ installationId, status: installation.status }, "Skipping sync for inactive installation");
    return 0;
  }

  const orgId = organizationId || installation?.organizationId?.toString();
  if (!orgId) {
    throw new Error(`No organization found for installation ${installationId}`);
  }

  const octokit = await getInstallationOctokit(installationId);
  const authorizedRepoIds: number[] = [];

  // Paginate all repositories currently accessible to this installation
  const repos = await octokit.paginate(
    octokit.apps.listReposAccessibleToInstallation,
    { per_page: 100 }
  );

  for (const repo of repos) {
    authorizedRepoIds.push(repo.id);
    const visibility =
      repo.visibility === "public" || repo.visibility === "internal"
        ? repo.visibility
        : repo.private
          ? "private"
          : "public";

    await RepositoryModel.findOneAndUpdate(
      { githubRepoId: repo.id },
      {
        $set: {
          organizationId: orgId,
          installationId,
          name: repo.name,
          fullName: repo.full_name,
          ownerLogin: repo.owner.login,
          htmlUrl: repo.html_url,
          description: repo.description || undefined,
          visibility,
          defaultBranch: repo.default_branch || "main",
          language: repo.language || undefined,
          technologyStack: detectTechnologyStack(repo.language),
          archived: Boolean(repo.archived),
          authorized: true,
          syncState: "SYNCED",
          lastSyncedAt: new Date(),
        },
        $setOnInsert: {
          automationMode: "MONITORING_ONLY",
          automationPaused: false,
          aiDataProcessingApproved: false,
          policyOnboardingStatus: "NOT_CONFIGURED",
          requiredChecks: [],
          allowedDestinationBranches: [repo.default_branch || "main"],
          excludedPaths: [],
        },
      },
      { upsert: true, returnDocument: "after" }
    );
  }

  // Revoke repositories that are no longer authorized for this installation
  const revoked = await RepositoryModel.updateMany(
    {
      installationId,
      githubRepoId: { $nin: authorizedRepoIds },
      authorized: true,
    },
    {
      $set: {
        authorized: false,
        syncState: "REMOVED",
        lastSyncedAt: new Date(),
      },
    }
  );

  await GitHubInstallationModel.updateOne(
    { installationId },
    { $set: { lastSyncedAt: new Date(), lastSyncError: undefined } }
  );

  await recordActivityLog({
    organizationId: orgId,
    category: "SYNC",
    severity: "SUCCESS",
    title: "Repository Synchronization Completed",
    description: `Synchronized ${repos.length} authorized repositories (${revoked.modifiedCount} revoked).`,
    metadata: { installationId, count: repos.length, revoked: revoked.modifiedCount },
  });

  return repos.length;
}

export async function handleInstallationWebhookEvent(
  action: string,
  payload: Record<string, unknown>
): Promise<void> {
  await connectDatabase();
  const inst = payload.installation as {
    id: number;
    repository_selection?: string;
    permissions?: Record<string, string>;
    events?: string[];
    account?: { id: number; login: string; type?: string; avatar_url?: string };
  } | undefined;

  if (!inst?.id || !inst.account?.id) return;

  const account = inst.account;
  const accountType = account.type === "User" ? "User" : "Organization";

  if (action === "deleted") {
    await GitHubInstallationModel.updateOne(
      { installationId: inst.id },
      { $set: { status: "DELETED" } }
    );
    await RepositoryModel.updateMany(
      { installationId: inst.id },
      { $set: { authorized: false, syncState: "REMOVED" } }
    );
    await recordAuditLog({
      actorType: "WEBHOOK",
      action: "GITHUB_INSTALLATION_DELETED",
      resourceType: "GitHubInstallation",
      resourceId: String(inst.id),
      outcome: "SUCCESS",
    });
    return;
  }

  if (action === "suspend") {
    await GitHubInstallationModel.updateOne(
      { installationId: inst.id },
      { $set: { status: "SUSPENDED", suspendedAt: new Date() } }
    );
    await OrganizationModel.updateOne(
      { githubOrgId: account.id },
      { $set: { status: "SUSPENDED" } }
    );
    await recordAuditLog({
      actorType: "WEBHOOK",
      action: "GITHUB_INSTALLATION_SUSPENDED",
      resourceType: "GitHubInstallation",
      resourceId: String(inst.id),
      outcome: "SUCCESS",
    });
    return;
  }

  // created, unsuspend, new_permissions_accepted
  const org = await OrganizationModel.findOneAndUpdate(
    { githubOrgId: account.id },
    {
      $set: {
        name: account.login,
        slug: account.login.toLowerCase(),
        githubLogin: account.login,
        accountType,
        avatarUrl: account.avatar_url,
        status: "ACTIVE",
        lastSyncedAt: new Date(),
      },
      $addToSet: { installationIds: inst.id },
    },
    { upsert: true, returnDocument: "after" }
  );

  await linkOrganizationToMatchingUsers(org._id, account.id, account.login);

  await GitHubInstallationModel.findOneAndUpdate(
    { installationId: inst.id },
    {
      $set: {
        organizationId: org._id,
        accountId: account.id,
        accountLogin: account.login,
        accountType,
        repositorySelection: inst.repository_selection === "all" ? "all" : "selected",
        permissions: inst.permissions || {},
        events: inst.events || [],
        status: "ACTIVE",
        suspendedAt: undefined,
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  await syncInstallationRepositories(inst.id, org._id.toString());
}

export async function handleInstallationRepositoriesWebhook(
  payload: Record<string, unknown>
): Promise<void> {
  await connectDatabase();
  const inst = payload.installation as { id?: number } | undefined;
  if (!inst?.id) return;

  const removed = (payload.repositories_removed as Array<{ id: number }>) || [];
  if (removed.length > 0) {
    await RepositoryModel.updateMany(
      {
        installationId: inst.id,
        githubRepoId: { $in: removed.map((r) => r.id) },
      },
      { $set: { authorized: false, syncState: "REMOVED" } }
    );
  }

  const installation = await GitHubInstallationModel.findOne({ installationId: inst.id });
  if (installation && installation.status === "ACTIVE") {
    await syncInstallationRepositories(inst.id, installation.organizationId.toString());
  }
}

