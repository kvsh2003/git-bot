import { scanTextForSecrets } from "@/lib/security/redaction";
import type { SeverityLevel } from "@/constants";

export interface DeterministicSecurityIssue {
  source: "DETERMINISTIC_SECRET_SCAN" | "DETERMINISTIC_STATIC_RULE";
  ruleId: string;
  findingType: "SECRET_EXPOSURE" | "VULNERABILITY" | "INSECURE_PATTERN" | "CONFIGURATION";
  severity: SeverityLevel;
  title: string;
  description: string;
  file: string;
  line: number;
  recommendation: string;
}

const STATIC_RULES: Array<{
  ruleId: string;
  findingType: DeterministicSecurityIssue["findingType"];
  severity: SeverityLevel;
  title: string;
  description: string;
  recommendation: string;
  pattern: RegExp;
  fileFilter?: RegExp;
}> = [
  {
    ruleId: "UNSAFE_PULL_REQUEST_TARGET",
    findingType: "CONFIGURATION",
    severity: "CRITICAL",
    title: "Potentially Unsafe pull_request_target Workflow Checkout",
    description:
      "Workflow uses pull_request_target with untrusted PR head checkout, which can expose repository secrets.",
    recommendation:
      "Use pull_request trigger or never check out github.event.pull_request.head.sha in pull_request_target.",
    pattern: /pull_request_target/,
    fileFilter: /^\.github\/workflows\/.*\.ya?ml$/i,
  },
  {
    ruleId: "UNSAFE_EVAL",
    findingType: "VULNERABILITY",
    severity: "HIGH",
    title: "Dynamic Code Evaluation (eval / new Function)",
    description: "Use of eval() or new Function() introduces code injection risk.",
    recommendation: "Replace dynamic evaluation with safe structured parsers or explicit dispatch maps.",
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
  },
  {
    ruleId: "SHELL_INTERPOLATION_EXEC",
    findingType: "VULNERABILITY",
    severity: "HIGH",
    title: "Shell Command Execution with Template Interpolation",
    description: "Interpolating variables into child_process exec() may allow command injection.",
    recommendation: "Use execFile() or spawn() with explicit argument arrays instead of shell strings.",
    pattern: /\bexec(?:Sync)?\s*\(\s*`[^`]*\$\{/,
  },
  {
    ruleId: "DANGEROUS_INNER_HTML",
    findingType: "INSECURE_PATTERN",
    severity: "MEDIUM",
    title: "Unsanitized dangerouslySetInnerHTML Usage",
    description: "Rendering raw HTML via dangerouslySetInnerHTML can introduce XSS vulnerabilities.",
    recommendation: "Render JSX directly or sanitize untrusted HTML with a strict allowlist sanitizer.",
    pattern: /dangerouslySetInnerHTML/,
  },
  {
    ruleId: "DISABLE_TLS_VERIFICATION",
    findingType: "CONFIGURATION",
    severity: "HIGH",
    title: "Disabled TLS Certificate Verification",
    description: "Disabling TLS verification allows man-in-the-middle interception.",
    recommendation: "Remove rejectUnauthorized: false and NODE_TLS_REJECT_UNAUTHORIZED=0.",
    pattern: /(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0)/,
  },
];

export function scanDiffFilesDeterministically(
  files: Array<{ filename: string; patch?: string }>
): DeterministicSecurityIssue[] {
  const issues: DeterministicSecurityIssue[] = [];

  for (const file of files) {
    if (!file.patch) continue;

    // Extract added lines with approximate file line numbers from unified diff hunks
    const addedLines: Array<{ lineNum: number; text: string }> = [];
    let currentLine = 0;

    for (const rawLine of file.patch.split("\n")) {
      const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunkMatch) {
        currentLine = parseInt(hunkMatch[1], 10);
        continue;
      }
      if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
        addedLines.push({ lineNum: currentLine, text: rawLine.slice(1) });
        currentLine += 1;
      } else if (!rawLine.startsWith("-")) {
        currentLine += 1;
      }
    }

    // 1. Secret scanning on added lines
    const addedText = addedLines.map((l) => l.text).join("\n");
    const secretMatches = scanTextForSecrets(addedText);
    for (const match of secretMatches) {
      const realLine = addedLines[match.line - 1]?.lineNum ?? match.line;
      issues.push({
        source: "DETERMINISTIC_SECRET_SCAN",
        ruleId: match.ruleId,
        findingType: "SECRET_EXPOSURE",
        severity: match.severity,
        title: match.title,
        description: `Potential secret detected in added line: ${match.snippet}`,
        file: file.filename,
        line: realLine,
        recommendation:
          "Revoke and rotate the exposed credential immediately, remove it from Git history, and load secrets via environment variables or a secret manager.",
      });
    }

    // 2. Deterministic static security patterns
    for (const line of addedLines) {
      for (const rule of STATIC_RULES) {
        if (rule.fileFilter && !rule.fileFilter.test(file.filename)) continue;
        if (rule.pattern.test(line.text)) {
          issues.push({
            source: "DETERMINISTIC_STATIC_RULE",
            ruleId: rule.ruleId,
            findingType: rule.findingType,
            severity: rule.severity,
            title: rule.title,
            description: rule.description,
            file: file.filename,
            line: line.lineNum,
            recommendation: rule.recommendation,
          });
        }
      }
    }
  }

  return issues;
}

