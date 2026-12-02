import "dotenv/config";
import mongoose from "mongoose";
import { processJobBatch } from "@/workers/process-jobs";
import { logger } from "@/lib/logger";

function parseCliArgs(argv: string[]): {
  mode: "once" | "recover";
  maxJobs?: number;
  maxRuntimeSeconds?: number;
} {
  let mode: "once" | "recover" =
    process.env.WORKER_MODE === "recover" ? "recover" : "once";
  let maxJobs: number | undefined;
  let maxRuntimeSeconds: number | undefined;

  for (const arg of argv) {
    if (arg === "--mode=recover" || arg === "--recover") {
      mode = "recover";
    } else if (arg === "--mode=once") {
      mode = "once";
    } else if (arg.startsWith("--max-jobs=")) {
      const parsed = Number(arg.slice("--max-jobs=".length));
      if (Number.isFinite(parsed) && parsed > 0) maxJobs = parsed;
    } else if (arg.startsWith("--max-runtime=")) {
      const parsed = Number(arg.slice("--max-runtime=".length));
      if (Number.isFinite(parsed) && parsed >= 30) maxRuntimeSeconds = parsed;
    }
  }

  return { mode, maxJobs, maxRuntimeSeconds };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  logger.info(
    {
      mode: args.mode,
      maxJobs: args.maxJobs ?? process.env.MAX_JOBS_PER_RUN ?? 10,
      maxRuntimeSeconds:
        args.maxRuntimeSeconds ?? process.env.MAX_WORKER_RUNTIME_SECONDS ?? 180,
      githubActions: process.env.GITHUB_ACTIONS === "true",
    },
    "Starting finite Kaishi AI DevOps worker invocation"
  );

  const report = await processJobBatch(args);
  logger.info({ report }, "Finite Kaishi AI DevOps worker completed cleanly");
}

main()
  .catch((err) => {
    logger.fatal(
      { err: err instanceof Error ? err.message : String(err) },
      "Finite Kaishi AI DevOps worker encountered a fatal error"
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });

