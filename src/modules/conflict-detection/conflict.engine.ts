import { execFile } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import { connectDatabase } from "@/lib/database/connection";
import { getInstallationAccessToken, getInstallationOctokit } from "@/lib/github/app";
import {
  ConflictReportModel,
  PullRequestModel,
  RepositoryModel,
  type IConflictReport,
  type IConflictingFileDetail,
} from "@/models";
import { enqueueJob } from "@/lib/queue/job-queue";
import { recordActivityLog } from "@/modules/audit/audit.service";
import type { ConflictState } from "@/constants";
import { logger } from "@/lib/logger";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 45_000;
const MAX_GIT_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_MERGEABILITY_RETRIES = 4;

export interface DeterministicMergeabilityDecision {
  state: ConflictState;
  shouldRetry: boolean;
  diagnostics: string;
  suggestedResolution: string;
}

/**
 * Pure deterministic decision engine based on GitHub PR mergeability fields.
 * Never treats null/unknown mergeability as conflict-free.
 */
export function evaluateGitHubMergeability(input: {
  mergeable: boolean | null;
  mergeableState: string;
  draft: boolean;
  sourceBranch: string;
  destinationBranch: string;
  attemptNumber?: number;
}): DeterministicMergeabilityDecision {
  const attempt = input.attemptNumber ?? 1;
  const stateLower = (input.mergeableState || "unknown").toLowerCase();

  if (input.mergeable === null || stateLower === "unknown") {
    if (attempt < MAX_MERGEABILITY_RETRIES) {
      return {
        state: "ANALYSIS_PENDING",
        shouldRetry: true,
        diagnostics: `GitHub mergeability calculation is still pending (attempt ${attempt}/${MAX_MERGEABILITY_RETRIES}).`,
        suggestedResolution:
          "Wait for GitHub mergeability computation to finish or trigger a manual recheck.",
      };
    }
    return {
      state: "ANALYSIS_UNAVAILABLE",
      shouldRetry: false,
      diagnostics:
        "GitHub mergeability remained unknown after maximum retry attempts. Automatic merge is blocked.",
      suggestedResolution:
        "Trigger a recheck or update the branch locally to verify merge status.",
    };
  }

  if (input.mergeable === false || stateLower === "dirty") {
    return {
      state: "CONFLICT_DETECTED",
      shouldRetry: false,
      diagnostics: `Deterministic merge conflict detected between '${input.sourceBranch}' and '${input.destinationBranch}' (mergeable_state=${stateLower}).`,
      suggestedResolution: `Run: git fetch origin && git checkout ${input.sourceBranch} && git merge origin/${input.destinationBranch}, resolve conflicting files, verify tests, and push.`,
    };
  }

  if (stateLower === "behind") {
    return {
      state: "NO_CONFLICT",
      shouldRetry: false,
      diagnostics: `No merge conflict detected, but branch '${input.sourceBranch}' is behind '${input.destinationBranch}'.`,
      suggestedResolution: `Update '${input.sourceBranch}' with the latest changes from '${input.destinationBranch}'.`,
    };
  }

  return {
    state: "NO_CONFLICT",
    shouldRetry: false,
    diagnostics: `Clean mergeability confirmed by GitHub (mergeable=true, mergeable_state=${stateLower}${input.draft ? ", draft=true" : ""}).`,
    suggestedResolution: "No merge conflict resolution required.",
  };
}

/**
 * Safe isolated Git merge simulation.
 * - Uses argument arrays only (execFile, never shell interpolation).
 * - Disables Git hooks, custom merge drivers, submodules, credential helpers, and terminal prompts.
 * - Always cleans up temporary workspace in finally.
 */
export async function simulateMergeInIsolatedWorkspace(input: {
  cloneUrlWithToken: string;
  baseSha: string;
  headSha: string;
}): Promise<{
  attempted: boolean;
  succeeded: boolean;
  conflictingFiles: IConflictingFileDetail[];
  diagnostics: string;
}> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kaishi-conflict-"));
  const safeEnv: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV,
    PATH: process.env.PATH,
    HOME: tempDir,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "https",
  };

  const gitSafetyFlags = [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "submodule.recurse=false",
    "-c",
    "credential.helper=",
    "-c",
    "protocol.file.allow=never",
    "-c",
    "protocol.ext.allow=never",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "merge.renormalize=false",
  ];

  const runGit = async (args: string[]) =>
    execFileAsync("git", [...gitSafetyFlags, ...args], {
      cwd: tempDir,
      env: safeEnv,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
    });

  try {
    await runGit(["init", "--quiet"]);
    await runGit(["remote", "add", "origin", input.cloneUrlWithToken]);
    // Fetch with enough history to find the merge-base (fallback to full fetch if shallow lacks merge-base)
    await runGit([
      "fetch",
      "--depth=200",
      "--no-tags",
      "--no-recurse-submodules",
      "origin",
      input.baseSha,
      input.headSha,
    ]);

    let hasMergeBase = true;
    try {
      await runGit(["merge-base", input.baseSha, input.headSha]);
    } catch {
      hasMergeBase = false;
    }

    if (!hasMergeBase) {
      // Unshallow so Git can compute the true three-way merge-base
      await runGit([
        "fetch",
        "--unshallow",
        "--no-tags",
        "--no-recurse-submodules",
        "origin",
        input.baseSha,
        input.headSha,
      ]).catch(() =>
        runGit([
          "fetch",
          "--no-tags",
          "--no-recurse-submodules",
          "origin",
          input.baseSha,
          input.headSha,
        ])
      );
    }

    await runGit(["checkout", "--quiet", "--detach", input.baseSha]);

    try {
      await runGit([
        "-c",
        "user.name=Kaishi AI DevOps",
        "-c",
        "user.email=bot@kaishi-ai-devops.local",
        "merge",
        "--no-commit",
        "--no-ff",
        "--no-verify",
        input.headSha,
      ]);
      // Clean merge in simulation
      return {
        attempted: true,
        succeeded: true,
        conflictingFiles: [],
        diagnostics: "Isolated merge simulation succeeded without conflicts.",
      };
    } catch {
      // Inspect unmerged files deterministically via git status --porcelain & git diff --name-only --diff-filter=U
      const [{ stdout: statusOut }, { stdout: unmergedOut }] = await Promise.all([
        runGit(["status", "--porcelain"]),
        runGit(["diff", "--name-only", "--diff-filter=U"]).catch(() => ({ stdout: "" })),
      ]);
      const conflictingMap = new Map<string, IConflictingFileDetail>();

      for (const line of statusOut.split("\n")) {
        if (!line.trim()) continue;
        const code = line.slice(0, 2);
        const filePath = line.slice(3).trim();
        if (!filePath) continue;

        let conflictType: IConflictingFileDetail["conflictType"] | null = null;
        if (code === "UU") conflictType = "CONTENT";
        else if (code === "AA") conflictType = "ADD_ADD";
        else if (code === "UD" || code === "DU" || code === "DD") conflictType = "MODIFY_DELETE";
        else if (code === "AU" || code === "UA") conflictType = "RENAME";

        if (conflictType) {
          let sectionsCount = 0;
          try {
            const fullPath = path.join(tempDir, filePath);
            const stat = await fs.stat(fullPath);
            if (stat.isFile() && stat.size < 512 * 1024) {
              const content = await fs.readFile(fullPath, "utf8");
              const matches = content.match(/^<{7}\s/gm);
              sectionsCount = matches ? matches.length : 1;
            }
          } catch {
            // File may be deleted on one side
          }

          conflictingMap.set(filePath, {
            path: filePath,
            conflictType,
            sectionsCount,
          });
        }
      }

      for (const rawPath of unmergedOut.split("\n")) {
        const filePath = rawPath.trim();
        if (filePath && !conflictingMap.has(filePath)) {
          conflictingMap.set(filePath, {
            path: filePath,
            conflictType: "CONTENT",
            sectionsCount: 1,
          });
        }
      }

      const conflictingFiles = Array.from(conflictingMap.values());

      return {
        attempted: true,
        succeeded: true,
        conflictingFiles,
        diagnostics:
          conflictingFiles.length > 0
            ? `Isolated merge simulation identified ${conflictingFiles.length} conflicting file(s).`
            : "Merge simulation failed but exact conflicting file paths could not be extracted.",
      };
    }
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "Isolated Git merge simulation unavailable"
    );
    return {
      attempted: true,
      succeeded: false,
      conflictingFiles: [],
      diagnostics:
        "Deep Git workspace merge simulation could not complete; falling back to GitHub mergeability status without fabricating filenames.",
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runConflictDetectionForPR(input: {
  pullRequestId: string;
  attemptNumber?: number;
  enableDeepSimulation?: boolean;
}): Promise<IConflictReport | null> {
  await connectDatabase();
  const pr = await PullRequestModel.findById(input.pullRequestId);
  if (!pr || pr.state !== "open") return null;

  const repo = await RepositoryModel.findById(pr.repositoryId);
  if (!repo || !repo.authorized) return null;

  const octokit = await getInstallationOctokit(repo.installationId);
  const [owner, repoName] = repo.fullName.split("/");

  // Fetch fresh PR mergeability directly from GitHub
  const { data: ghPr } = await octokit.pulls.get({
    owner,
    repo: repoName,
    pull_number: pr.prNumber,
  });

  const attemptNumber = input.attemptNumber ?? 1;
  const decision = evaluateGitHubMergeability({
    mergeable: ghPr.mergeable ?? null,
    mergeableState: ghPr.mergeable_state || "unknown",
    draft: Boolean(ghPr.draft),
    sourceBranch: ghPr.head.ref,
    destinationBranch: ghPr.base.ref,
    attemptNumber,
  });

  // Check if previously conflicted PR is now resolved
  let finalState: ConflictState = decision.state;
  const previouslyConflicted =
    pr.conflictState === "CONFLICT_DETECTED" || pr.conflictState === "RESOLUTION_REQUIRED";
  if (previouslyConflicted && decision.state === "NO_CONFLICT") {
    finalState = "RESOLVED";
  }

  let deepAttempted = false;
  let deepSucceeded = false;
  let conflictingFiles: IConflictingFileDetail[] = [];
  let diagnostics = decision.diagnostics;

  if (finalState === "CONFLICT_DETECTED" && (input.enableDeepSimulation ?? true)) {
    try {
      const token = await getInstallationAccessToken(repo.installationId);
      const cloneUrlWithToken = `https://x-access-token:${token}@github.com/${owner}/${repoName}.git`;
      const sim = await simulateMergeInIsolatedWorkspace({
        cloneUrlWithToken,
        baseSha: ghPr.base.sha,
        headSha: ghPr.head.sha,
      });
      deepAttempted = sim.attempted;
      deepSucceeded = sim.succeeded;
      conflictingFiles = sim.conflictingFiles;
      diagnostics = `${decision.diagnostics} ${sim.diagnostics}`;
      if (conflictingFiles.length > 0) {
        finalState = "RESOLUTION_REQUIRED";
      }
    } catch {
      // Keep GitHub-based conflict state without inventing files
    }
  }

  const report = await ConflictReportModel.create({
    organizationId: repo.organizationId,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    prNumber: pr.prNumber,
    headSha: ghPr.head.sha,
    baseSha: ghPr.base.sha,
    sourceBranch: ghPr.head.ref,
    destinationBranch: ghPr.base.ref,
    state: finalState,
    githubMergeable: ghPr.mergeable ?? null,
    githubMergeableState: ghPr.mergeable_state || "unknown",
    deepAnalysisAttempted: deepAttempted,
    deepAnalysisSucceeded: deepSucceeded,
    conflictingFiles,
    diagnostics,
    suggestedResolution: decision.suggestedResolution,
    isStale: false,
    analyzedAt: new Date(),
    resolvedAt: finalState === "RESOLVED" ? new Date() : undefined,
  });

  await PullRequestModel.updateOne(
    { _id: pr._id },
    {
      $set: {
        headSha: ghPr.head.sha,
        baseSha: ghPr.base.sha,
        mergeable: ghPr.mergeable ?? null,
        mergeableState: ghPr.mergeable_state || "unknown",
        conflictState: finalState,
        latestConflictReportId: report._id,
      },
    }
  );

  // Retry with controlled exponential backoff when mergeability is temporarily unknown
  if (decision.shouldRetry) {
    const delayMs = Math.min(60_000, 5000 * Math.pow(2, attemptNumber - 1));
    await enqueueJob({
      type: "CONFLICT_DETECTION",
      idempotencyKey: `conflict-retry:${repo.githubRepoId}:${pr.prNumber}:${ghPr.head.sha}:attempt-${attemptNumber + 1}`,
      lockKey: `pr:${repo.githubRepoId}:${pr.prNumber}`,
      priority: 75,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      delayMs,
      payload: {
        pullRequestId: pr._id.toString(),
        attemptNumber: attemptNumber + 1,
      },
    });
  }

  // Trigger developer notification on newly detected conflict
  if (finalState === "CONFLICT_DETECTED" || finalState === "RESOLUTION_REQUIRED") {
    await recordActivityLog({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      category: "CONFLICT",
      severity: "WARNING",
      title: `Merge Conflict Detected on PR #${pr.prNumber}`,
      description:
        conflictingFiles.length > 0
          ? `Conflicting files: ${conflictingFiles.map((f) => f.path).join(", ")}`
          : `GitHub reported merge conflicts between ${pr.sourceBranch} and ${pr.destinationBranch}.`,
    });

    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:conflict:${pr._id.toString()}:${ghPr.head.sha}:${ghPr.base.sha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      priority: 70,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "MERGE_CONFLICT",
        headSha: ghPr.head.sha,
        conflictingFiles: conflictingFiles.map((f) => f.path),
      },
    });
  }

  return report;
}
