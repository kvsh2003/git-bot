import { loadProjectEnv } from "../src/config/load-env";
const loadedFiles = loadProjectEnv();

import { disconnectDatabase } from "../src/lib/database/connection";
import { runFullIntegrationVerification } from "../src/modules/integrations/verification.service";

function parseCliTestEmail(): string | undefined {
  const idx = process.argv.indexOf("--test-email");
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return undefined;
}

async function main() {
  console.log("==============================================================");
  console.log("  Kaishi AI DevOps — Integration & Configuration Verification");
  console.log("==============================================================");
  console.log(`Loaded env files (Next.js precedence): ${loadedFiles.join(", ") || "process.env only"}`);

  const testEmailRecipient = parseCliTestEmail();
  const report = await runFullIntegrationVerification({
    testEmailRecipient,
    includeGitCheck: true,
  });

  console.log(`Timestamp:          ${report.timestamp}`);
  console.log(`AUTO_MERGE_ENABLED: ${report.autoMergeEnabled}`);
  console.log(`KILL_SWITCH_ACTIVE: ${report.killSwitchActive}\n`);

  let hasFailures = false;
  for (const svc of report.services) {
    if (svc.status === "FAILED") hasFailures = true;
    const tag = `[${svc.status}]`.padEnd(16);
    console.log(`${tag} ${svc.name}`);
    console.log(`                 ${svc.summary}`);
    if (svc.details && Object.keys(svc.details).length > 0) {
      const compact = JSON.stringify(svc.details);
      console.log(`                 Details: ${compact.slice(0, 600)}${compact.length > 600 ? "..." : ""}`);
    }
    if (svc.troubleshooting) {
      console.log(`                 Action:  ${svc.troubleshooting}`);
    }
    console.log("");
  }

  await disconnectDatabase().catch(() => {});
  process.exit(hasFailures ? 1 : 0);
}

main().catch(async (err) => {
  console.error(
    "Integration verification crashed:",
    err instanceof Error ? err.message : String(err)
  );
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
