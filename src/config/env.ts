import { z } from "zod";

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === "boolean") return val;
    return val.trim().toLowerCase() === "true" || val.trim() === "1";
  })
  .default(false);

const booleanStringDefaultTrue = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === "boolean") return val;
    const lower = val.trim().toLowerCase();
    if (lower === "") return true;
    return lower === "true" || lower === "1";
  })
  .default(true);

const trimmedOptional = z
  .string()
  .optional()
  .default("")
  .transform((v) => v.trim());

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  VERCEL: trimmedOptional,
  VERCEL_ENV: z.enum(["production", "preview", "development", ""]).optional().default(""),
  VERCEL_URL: trimmedOptional,
  VERCEL_REGION: trimmedOptional,

  APP_NAME: z.string().trim().min(1).default("Kaishi AI DevOps"),
  APP_URL: z.string().trim().url().default("http://localhost:3000"),

  MONGODB_URI: z
    .string()
    .trim()
    .min(1)
    .refine(
      (v) => v.startsWith("mongodb://") || v.startsWith("mongodb+srv://"),
      "MONGODB_URI must start with mongodb:// or mongodb+srv://"
    )
    .default("mongodb://localhost:27017/kaishi_ai_devops"),

  AUTH_SECRET: trimmedOptional,
  AUTH_URL: z
    .string()
    .trim()
    .url()
    .optional()
    .default("http://localhost:3000"),
  AUTH_GITHUB_ID: trimmedOptional,
  AUTH_GITHUB_SECRET: trimmedOptional,
  SUPER_ADMIN_GITHUB_USER_ID: trimmedOptional,

  GITHUB_APP_ID: trimmedOptional,
  GITHUB_APP_SLUG: trimmedOptional,
  GITHUB_APP_PRIVATE_KEY: trimmedOptional,
  GITHUB_APP_PRIVATE_KEY_PATH: trimmedOptional,
  GITHUB_WEBHOOK_SECRET: trimmedOptional,

  GEMINI_API_KEY: trimmedOptional,
  GEMINI_MODEL: z.string().trim().optional().default("gemini-2.5-flash"),
  GEMINI_FALLBACK_MODEL: z.string().trim().optional().default("gemini-2.5-pro"),
  GEMINI_MAX_INPUT_TOKENS: z.coerce.number().int().positive().default(20000),
  GEMINI_DAILY_TOKEN_LIMIT: z.coerce.number().int().positive().default(100000),
  MAX_DAILY_GEMINI_REQUESTS: z.coerce.number().int().positive().default(200),

  SMTP_HOST: trimmedOptional,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: booleanString,
  SMTP_USER: trimmedOptional,
  SMTP_PASSWORD: trimmedOptional,
  EMAIL_FROM: z
    .string()
    .trim()
    .optional()
    .default("Kaishi AI DevOps <noreply@example.com>"),
  SMTP_TEST_RECIPIENT: trimmedOptional,
  EMAIL_HTTP_PROVIDER_URL: trimmedOptional,
  EMAIL_HTTP_PROVIDER_API_KEY: trimmedOptional,
  MAX_DAILY_EMAILS: z.coerce.number().int().positive().default(100),

  ENCRYPTION_MASTER_KEY: trimmedOptional,

  JOB_PROCESSOR: z
    .enum(["github-actions", "vercel", "mongo_worker"])
    .default("github-actions"),
  CENTRAL_WORKER_REPOSITORY: trimmedOptional,
  CENTRAL_WORKER_INSTALLATION_ID: trimmedOptional,
  CENTRAL_WORKER_DISPATCH_TOKEN: trimmedOptional,
  FREE_TIER_MODE: booleanStringDefaultTrue,
  MAX_JOBS_PER_RUN: z.coerce.number().int().min(1).max(100).default(10),
  MAX_WORKER_RUNTIME_SECONDS: z.coerce.number().int().min(30).max(900).default(180),
  MAX_DAILY_WORKER_RUNS: z.coerce.number().int().min(1).max(500).default(20),
  GITHUB_ACTIONS_MONTHLY_MINUTES_BUDGET: z.coerce
    .number()
    .int()
    .min(60)
    .max(50000)
    .default(1800),
  MONGODB_STORAGE_SOFT_LIMIT_MB: z.coerce.number().int().min(50).max(5120).default(450),
  CRON_SECRET: trimmedOptional,
  ALLOW_PREVIEW_AUTOMATION: booleanString,

  AUTO_MERGE_ENABLED: booleanString,
  AI_REVIEW_ENABLED: booleanString,
  EMAIL_NOTIFICATIONS_ENABLED: booleanString,
  AUTOMATION_KILL_SWITCH: booleanString,

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(3),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  JOB_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  RECONCILIATION_INTERVAL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .default(300),

  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  DEFAULT_TIMEZONE: z.string().trim().min(2).default("Asia/Tokyo"),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function isPreviewDeploymentBlocked(): boolean {
  const env = getEnv();
  return env.VERCEL_ENV === "preview" && !env.ALLOW_PREVIEW_AUTOMATION;
}

export function isRunningOnVercel(): boolean {
  const env = getEnv();
  return Boolean(env.VERCEL || env.VERCEL_ENV);
}

export function validateEnvSafe(): {
  valid: boolean;
  issues: Array<{ variable: string; message: string }>;
  nextPublicSecretLeakKeys: string[];
  config?: EnvConfig;
} {
  const nextPublicSecretLeakKeys = Object.keys(process.env).filter(
    (k) =>
      k.startsWith("NEXT_PUBLIC_") &&
      /(SECRET|KEY|TOKEN|PASSWORD|PRIVATE|MONGODB_URI)/i.test(k)
  );

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => ({
        variable: i.path.join(".") || "env",
        message: i.message,
      })),
      nextPublicSecretLeakKeys,
    };
  }

  return {
    valid: nextPublicSecretLeakKeys.length === 0,
    issues: nextPublicSecretLeakKeys.map((k) => ({
      variable: k,
      message: "Secret-like variable must never be prefixed with NEXT_PUBLIC_",
    })),
    nextPublicSecretLeakKeys,
    config: parsed.data,
  };
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export interface IntegrationReadiness {
  mongodb: boolean;
  auth: boolean;
  githubOAuth: boolean;
  githubApp: boolean;
  githubWebhook: boolean;
  gemini: boolean;
  smtp: boolean;
  emailHttpFallback: boolean;
  encryption: boolean;
  githubActionsWorker: boolean;
  vercelQueues: boolean;
  cronSecret: boolean;
}

export function getIntegrationReadiness(): IntegrationReadiness {
  const env = getEnv();
  return {
    mongodb: Boolean(env.MONGODB_URI),
    auth: Boolean(env.AUTH_SECRET && env.AUTH_SECRET.length >= 32),
    githubOAuth: Boolean(env.AUTH_GITHUB_ID && env.AUTH_GITHUB_SECRET),
    githubApp: Boolean(
      env.GITHUB_APP_ID &&
        (env.GITHUB_APP_PRIVATE_KEY || env.GITHUB_APP_PRIVATE_KEY_PATH)
    ),
    githubWebhook: Boolean(env.GITHUB_WEBHOOK_SECRET),
    gemini: Boolean(env.GEMINI_API_KEY),
    smtp: Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD),
    emailHttpFallback: Boolean(env.EMAIL_HTTP_PROVIDER_URL && env.EMAIL_HTTP_PROVIDER_API_KEY),
    encryption: Boolean(env.ENCRYPTION_MASTER_KEY && env.ENCRYPTION_MASTER_KEY.length >= 32),
    githubActionsWorker: Boolean(
      env.JOB_PROCESSOR === "github-actions" && env.CENTRAL_WORKER_REPOSITORY
    ),
    vercelQueues: env.JOB_PROCESSOR === "vercel",
    cronSecret: Boolean(env.CRON_SECRET && env.CRON_SECRET.length >= 16),
  };
}
