import fs from "fs";
import path from "path";
import dotenv from "dotenv";

/**
 * Loads environment variables in the same precedence order as Next.js:
 * 1. Already-set process.env variables (highest precedence)
 * 2. .env.<NODE_ENV>.local
 * 3. .env.local (skipped when NODE_ENV === "test")
 * 4. .env.<NODE_ENV>
 * 5. .env (lowest precedence)
 */
export function loadProjectEnv(cwd = process.cwd()): string[] {
  const nodeEnv = process.env.NODE_ENV || "development";
  const candidates = [
    `.env.${nodeEnv}.local`,
    ...(nodeEnv !== "test" ? [".env.local"] : []),
    `.env.${nodeEnv}`,
    ".env",
  ];

  const loadedFiles: string[] = [];
  for (const filename of candidates) {
    const fullPath = path.resolve(cwd, filename);
    if (fs.existsSync(fullPath)) {
      dotenv.config({ path: fullPath, override: false, quiet: true });
      loadedFiles.push(filename);
    }
  }
  return loadedFiles;
}

