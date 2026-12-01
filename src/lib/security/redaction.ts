import { SENSITIVE_FILE_PATTERNS } from "@/constants";

export interface SecretPatternMatch {
  ruleId: string;
  title: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  line: number;
  snippet: string;
}

const SECRET_REGEXES: Array<{
  ruleId: string;
  title: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  pattern: RegExp;
}> = [
  {
    ruleId: "PRIVATE_KEY_BLOCK",
    title: "Private Key Block Detected",
    severity: "CRITICAL",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    ruleId: "GITHUB_PAT",
    title: "GitHub Personal Access Token",
    severity: "CRITICAL",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/g,
  },
  {
    ruleId: "GITHUB_FINE_GRAINED_PAT",
    title: "GitHub Fine-Grained Token",
    severity: "CRITICAL",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  },
  {
    ruleId: "AWS_ACCESS_KEY",
    title: "AWS Access Key ID",
    severity: "CRITICAL",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    ruleId: "GOOGLE_API_KEY",
    title: "Google API Key",
    severity: "HIGH",
    pattern: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
  },
  {
    ruleId: "STRIPE_SECRET_KEY",
    title: "Stripe Live Secret Key",
    severity: "CRITICAL",
    pattern: /\bsk_live_[0-9a-zA-Z]{24,}\b/g,
  },
  {
    ruleId: "MONGODB_URI_CREDENTIALS",
    title: "MongoDB Connection String with Credentials",
    severity: "HIGH",
    pattern: /mongodb(?:\+srv)?:\/\/[^:\s]+:[^@\s]+@[^\s"']+/gi,
  },
  {
    ruleId: "GENERIC_SECRET_ASSIGNMENT",
    title: "Hardcoded Secret or Password Assignment",
    severity: "HIGH",
    pattern:
      /(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|private[_-]?key)\s*[:=]\s*["'][A-Za-z0-9_\-/.+=]{16,}["']/gi,
  },
  {
    ruleId: "JWT_TOKEN",
    title: "Hardcoded JWT Token",
    severity: "MEDIUM",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
];

export function isSensitiveOrExcludedFile(
  filePath: string,
  extraExcludedPatterns: string[] = []
): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  if (SENSITIVE_FILE_PATTERNS.some((re) => re.test(normalized))) {
    return true;
  }
  for (const rawPattern of extraExcludedPatterns) {
    const trimmed = rawPattern.trim();
    if (!trimmed) continue;
    // Simple safe glob matching (* and **) without ReDoS
    const escaped = trimmed
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    if (new RegExp(`(^|/)${escaped}$`, "i").test(normalized)) {
      return true;
    }
  }
  return false;
}

export function redactSecrets(input: string): string {
  let output = input;
  for (const { pattern, ruleId } of SECRET_REGEXES) {
    output = output.replace(pattern, `[REDACTED:${ruleId}]`);
  }
  return output;
}

export function scanTextForSecrets(content: string): SecretPatternMatch[] {
  const findings: SecretPatternMatch[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    for (const rule of SECRET_REGEXES) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(lineText)) {
        findings.push({
          ruleId: rule.ruleId,
          title: rule.title,
          severity: rule.severity,
          line: i + 1,
          snippet: redactSecrets(lineText).slice(0, 140),
        });
      }
    }
  }
  return findings;
}

