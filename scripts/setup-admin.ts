import { loadProjectEnv } from "../src/config/load-env";
loadProjectEnv();

import readline from "readline/promises";
import { stdin as input, stdout as output } from "process";
import { createFirstSuperAdmin, isInitialSetupRequired } from "../src/modules/auth/setup.service";
import { disconnectDatabase } from "../src/lib/database/connection";

async function main() {
  const required = await isInitialSetupRequired();
  if (!required) {
    console.log("Super Admin already exists. Setup script aborted safely.");
    await disconnectDatabase();
    return;
  }

  let name = process.env.INIT_ADMIN_NAME;
  let email = process.env.INIT_ADMIN_EMAIL;
  let password = process.env.INIT_ADMIN_PASSWORD;
  let githubUsername = process.env.INIT_ADMIN_GITHUB_USERNAME;

  if (!name || !email || !password) {
    const rl = readline.createInterface({ input, output });
    try {
      name = name || (await rl.question("Super Admin Full Name: "));
      email = email || (await rl.question("Super Admin Email: "));
      githubUsername = githubUsername || (await rl.question("GitHub Username (optional): "));
      password = password || (await rl.question("Password (min 12 chars): "));
    } finally {
      rl.close();
    }
  }

  const admin = await createFirstSuperAdmin({
    name: name.trim(),
    email: email.trim(),
    password: password.trim(),
    githubUsername: githubUsername?.trim() || undefined,
  });

  console.log(`Super Admin initialized successfully: ${admin.email} (${admin.id})`);
  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error("Failed to setup Super Admin:", err instanceof Error ? err.message : err);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});

