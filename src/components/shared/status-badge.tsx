import { Badge } from "@/components/ui/badge";

export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <Badge variant="outline">Unknown</Badge>;
  const s = status.toUpperCase();

  if (
    [
      "NO_CONFLICT",
      "RESOLVED",
      "PASSED",
      "APPROVED",
      "ELIGIBLE",
      "ELIGIBLE_FOR_MERGE",
      "MERGED",
      "AUTO_MERGED",
      "SUCCESS",
      "COMPLETED",
      "CLEAN",
      "HEALTHY",
      "ACTIVE",
      "SENT",
      "SYNCED",
      "LOW",
      "VERIFIED",
    ].includes(s)
  ) {
    return <Badge variant="success">{status.replace(/_/g, " ")}</Badge>;
  }

  if (
    [
      "CONFLICT_DETECTED",
      "RESOLUTION_REQUIRED",
      "FAILED",
      "BLOCKED",
      "MERGE_BLOCKED",
      "CHANGES_REQUESTED",
      "FINDINGS_DETECTED",
      "CRITICAL",
      "HIGH",
      "DEAD_LETTER",
      "UNHEALTHY",
      "SUSPENDED",
      "DENIED",
      "REJECTED_BY_POLICY",
      "ERROR",
      "REMOVED",
    ].includes(s)
  ) {
    return <Badge variant="danger">{status.replace(/_/g, " ")}</Badge>;
  }

  if (
    [
      "ANALYSIS_PENDING",
      "RECHECKING",
      "PENDING",
      "RUNNING",
      "MEDIUM",
      "STALE",
      "DEGRADED",
      "WARNING",
      "UNAVAILABLE",
      "ANALYSIS_UNAVAILABLE",
      "IN_PROGRESS",
      "QUEUED_NATIVE",
    ].includes(s)
  ) {
    return <Badge variant="warning">{status.replace(/_/g, " ")}</Badge>;
  }

  if (["AUTOMATIC_MERGE", "AI_REVIEW_MANUAL_MERGE", "CONFLICT_DETECTION_NOTIFY"].includes(s)) {
    return <Badge variant="accent">{status.replace(/_/g, " ")}</Badge>;
  }

  if (["OPEN", "INFO", "CONFIGURED"].includes(s)) {
    return <Badge variant="info">{status.replace(/_/g, " ")}</Badge>;
  }

  return <Badge variant="default">{status.replace(/_/g, " ")}</Badge>;
}

