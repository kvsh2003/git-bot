import pino from "pino";

const REDACT_PATHS = [
  "password",
  "passwordHash",
  "secret",
  "token",
  "accessToken",
  "privateKey",
  "apiKey",
  "authorization",
  "cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-hub-signature-256']",
  "*.password",
  "*.secret",
  "*.token",
  "*.privateKey",
  "*.apiKey",
  "*.smtpPassword",
];

export const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  base: {
    service: "kaishi-ai-devops",
    env: process.env.NODE_ENV || "development",
  },
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function createChildLogger(context: Record<string, unknown>) {
  return logger.child(context);
}

