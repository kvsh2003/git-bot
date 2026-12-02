import fs from "fs";
import path from "path";
import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { IntegrationConfigModel } from "@/models/IntegrationConfig";
import { decryptSecret } from "@/lib/security/encryption";
import { logger } from "@/lib/logger";

let cachedApp: App | null = null;
let cachedAppFingerprint = "";

export interface ResolvedGitHubAppRuntimeConfig {
  appId: string;
  appSlug: string;
  privateKey: string | null;
  webhookSecret: string;
  source: "dashboard" | "env" | "unconfigured";
}

export function resolveGitHubPrivateKeyPath(): string | null {
  const env = getEnv();
  if (!env.GITHUB_APP_PRIVATE_KEY_PATH) return null;
  return path.isAbsolute(env.GITHUB_APP_PRIVATE_KEY_PATH)
    ? env.GITHUB_APP_PRIVATE_KEY_PATH
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.GITHUB_APP_PRIVATE_KEY_PATH);
}

export function normalizePrivateKeyPem(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  if (trimmed.includes("BEGIN") && trimmed.includes("PRIVATE KEY")) {
    return trimmed.replace(/\\n/g, "\n").trim();
  }
  // Support base64-encoded PEM stored in Vercel Environment Variables
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
    if (decoded.includes("BEGIN") && decoded.includes("PRIVATE KEY")) {
      return decoded.replace(/\\n/g, "\n").trim();
    }
  } catch {
    // Fall through to raw trimmed value
  }
  return trimmed.replace(/\\n/g, "\n").trim();
}

export function loadGitHubPrivateKey(): string | null {
  const env = getEnv();
  if (env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_PRIVATE_KEY.trim().length > 0) {
    return normalizePrivateKeyPem(env.GITHUB_APP_PRIVATE_KEY);
  }
  const resolved = resolveGitHubPrivateKeyPath();
  if (resolved && fs.existsSync(/*turbopackIgnore: true*/ resolved)) {
    return normalizePrivateKeyPem(
      fs.readFileSync(/*turbopackIgnore: true*/ resolved, "utf8")
    );
  }
  return null;
}

/**
 * Resolves effective GitHub App credentials from dashboard-configured encrypted MongoDB config
 * first (if saved by Super Admin after login), falling back to environment variables.
 */
export async function resolveGitHubAppRuntimeConfig(): Promise<ResolvedGitHubAppRuntimeConfig> {
  const env = getEnv();
  let appId = env.GITHUB_APP_ID || "";
  let appSlug = env.GITHUB_APP_SLUG || "";
  let privateKey = loadGitHubPrivateKey();
  let webhookSecret = env.GITHUB_WEBHOOK_SECRET || "";
  let source: "dashboard" | "env" | "unconfigured" =
    appId && privateKey ? "env" : "unconfigured";

  try {
    await connectDatabase();
    const doc = await IntegrationConfigModel.findOne({ provider: "GITHUB_APP" }).lean();
    const meta = (doc?.metadata || {}) as {
      appId?: string;
      appSlug?: string;
      privateKeyEncrypted?: string;
      webhookSecretEncrypted?: string;
      configuredViaDashboard?: boolean;
    };

    if (meta.configuredViaDashboard) {
      if (meta.appId) appId = String(meta.appId).trim();
      if (meta.appSlug) appSlug = String(meta.appSlug).trim();
      if (meta.privateKeyEncrypted) {
        privateKey = decryptSecret(meta.privateKeyEncrypted).replace(/\\n/g, "\n").trim();
      }
      if (meta.webhookSecretEncrypted) {
        webhookSecret = decryptSecret(meta.webhookSecretEncrypted).trim();
      }
      if (appId && privateKey) {
        source = "dashboard";
      }
    }
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "Falling back to environment GitHub App configuration"
    );
  }

  return { appId, appSlug, privateKey, webhookSecret, source };
}

export function isGitHubAppConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.GITHUB_APP_ID && loadGitHubPrivateKey());
}

export async function isGitHubAppConfiguredAsync(): Promise<boolean> {
  const cfg = await resolveGitHubAppRuntimeConfig();
  return Boolean(cfg.appId && cfg.privateKey);
}

export async function getGitHubAppAsync(): Promise<App> {
  const cfg = await resolveGitHubAppRuntimeConfig();
  if (!cfg.appId || !cfg.privateKey) {
    throw new Error(
      "GitHub App is not configured. Configure it in Dashboard -> Integrations or via .env."
    );
  }
  const fingerprint = `${cfg.appId}:${cfg.privateKey.length}:${cfg.source}`;
  if (cachedApp && cachedAppFingerprint === fingerprint) {
    return cachedApp;
  }

  cachedApp = new App({
    appId: cfg.appId,
    privateKey: cfg.privateKey,
    Octokit: Octokit,
  });
  cachedAppFingerprint = fingerprint;
  return cachedApp;
}

export function getGitHubApp(): App {
  if (cachedApp) return cachedApp;
  const env = getEnv();
  const privateKey = loadGitHubPrivateKey();

  if (!env.GITHUB_APP_ID || !privateKey) {
    throw new Error(
      "GitHub App is not configured. Provide GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY or configure in Integrations."
    );
  }

  cachedApp = new App({
    appId: env.GITHUB_APP_ID,
    privateKey,
    Octokit: Octokit,
  });
  cachedAppFingerprint = `${env.GITHUB_APP_ID}:${privateKey.length}:env`;

  return cachedApp;
}

export function resetGitHubAppCache(): void {
  cachedApp = null;
  cachedAppFingerprint = "";
}

export async function getInstallationOctokit(installationId: number): Promise<Octokit> {
  const app = await getGitHubAppAsync();
  const octokit = await app.getInstallationOctokit(installationId);
  return octokit as unknown as Octokit;
}

export async function getInstallationAccessToken(installationId: number): Promise<string> {
  const app = await getGitHubAppAsync();
  const response = await app.octokit.request(
    "POST /app/installations/{installation_id}/access_tokens",
    { installation_id: installationId }
  );
  return response.data.token;
}

export interface GitHubInstallationInspection {
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
  suspended: boolean;
  permissions: Record<string, string>;
  missingBaselinePermissions: string[];
  repositoriesCount: number;
  repositories: Array<{
    id: number;
    fullName: string;
    visibility: string;
    defaultBranch: string;
    archived: boolean;
  }>;
  error?: string;
}

export const BASELINE_GITHUB_PERMISSIONS: Record<string, readonly string[]> = {
  metadata: ["read", "write"],
  contents: ["read", "write"],
  pull_requests: ["write"],
  checks: ["write"],
  statuses: ["read", "write"],
  actions: ["read", "write"],
};

export function evaluateGitHubPermissions(permissions: Record<string, string>): {
  missing: string[];
  autoMergeCapable: boolean;
} {
  const missing: string[] = [];
  for (const [perm, accepted] of Object.entries(BASELINE_GITHUB_PERMISSIONS)) {
    const granted = permissions[perm];
    if (!granted || !accepted.includes(granted)) {
      missing.push(`${perm} (expected ${accepted.join("/")}, got ${granted || "none"})`);
    }
  }
  return {
    missing,
    autoMergeCapable: permissions.contents === "write",
  };
}

export async function verifyGitHubAppConnection(options?: {
  includeRepositories?: boolean;
}): Promise<{
  ok: boolean;
  appSlug?: string;
  appName?: string;
  appId?: number;
  permissions?: Record<string, string>;
  missingAppPermissions?: string[];
  autoMergeCapable?: boolean;
  installationsCount?: number;
  installations?: GitHubInstallationInspection[];
  totalRepositories?: number;
  error?: string;
}> {
  const cfg = await resolveGitHubAppRuntimeConfig();
  if (!cfg.appId || !cfg.privateKey) {
    const resolvedPath = resolveGitHubPrivateKeyPath();
    const pathMissing = resolvedPath && !fs.existsSync(/*turbopackIgnore: true*/ resolvedPath);
    return {
      ok: false,
      error: pathMissing
        ? `GitHub App private key file not found at ${resolvedPath}`
        : "GitHub App credentials are not configured",
    };
  }

  try {
    const app = await getGitHubAppAsync();
    const { data: appInfo } = await app.octokit.request("GET /app");
    const { data: rawInstallations } = await app.octokit.request("GET /app/installations", {
      per_page: 100,
    });

    const appPermissions = (appInfo?.permissions as Record<string, string>) ?? {};
    const appPermEval = evaluateGitHubPermissions(appPermissions);

    const installations: GitHubInstallationInspection[] = [];
    let totalRepositories = 0;

    if (options?.includeRepositories) {
      for (const inst of rawInstallations) {
        const account = inst.account as { login?: string; name?: string; type?: string } | null;
        const perms = (inst.permissions as Record<string, string>) ?? {};
        const permEval = evaluateGitHubPermissions(perms);
        const suspended = Boolean(inst.suspended_at);

        const inspection: GitHubInstallationInspection = {
          installationId: inst.id,
          accountLogin: account?.login || account?.name || `installation-${inst.id}`,
          accountType: account?.type || "Organization",
          repositorySelection: inst.repository_selection || "selected",
          suspended,
          permissions: perms,
          missingBaselinePermissions: permEval.missing,
          repositoriesCount: 0,
          repositories: [],
        };

        if (!suspended) {
          try {
            const octokit = await getInstallationOctokit(inst.id);
            const repos = await octokit.paginate(
              octokit.apps.listReposAccessibleToInstallation,
              { per_page: 100 }
            );
            inspection.repositoriesCount = repos.length;
            inspection.repositories = repos.map((r) => ({
              id: r.id,
              fullName: r.full_name,
              visibility: r.visibility || (r.private ? "private" : "public"),
              defaultBranch: r.default_branch || "main",
              archived: Boolean(r.archived),
            }));
            totalRepositories += repos.length;
          } catch (repoErr) {
            inspection.error =
              repoErr instanceof Error ? repoErr.message : "Failed listing repositories";
          }
        }

        installations.push(inspection);
      }
    }

    return {
      ok: true,
      appSlug: appInfo?.slug ?? undefined,
      appName: appInfo?.name ?? undefined,
      appId: appInfo?.id ?? undefined,
      permissions: appPermissions,
      missingAppPermissions: appPermEval.missing,
      autoMergeCapable: appPermEval.autoMergeCapable,
      installationsCount: rawInstallations.length,
      ...(options?.includeRepositories ? { installations, totalRepositories } : {}),
    };
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      "GitHub App connection verification failed"
    );
    return {
      ok: false,
      error: err instanceof Error ? err.message : "GitHub App verification failed",
    };
  }
}

export async function getInstallationRateLimit(installationId: number): Promise<{
  limit: number;
  remaining: number;
  resetAt: string;
} | null> {
  try {
    const octokit = await getInstallationOctokit(installationId);
    const { data } = await octokit.rateLimit.get();
    return {
      limit: data.resources.core.limit,
      remaining: data.resources.core.remaining,
      resetAt: new Date(data.resources.core.reset * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}
