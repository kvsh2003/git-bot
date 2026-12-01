"use client";

import * as React from "react";
import Link from "next/link";
import { GitMerge, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { useToast } from "@/components/shared/toast";
import { formatDateTime } from "@/utils/format";

interface ConflictRow {
  _id: string;
  prNumber: number;
  sourceBranch: string;
  destinationBranch: string;
  state: string;
  diagnostics: string;
  suggestedResolution: string;
  conflictingFiles: Array<{ path: string; conflictType: string; sectionsCount: number }>;
  analyzedAt: string;
  repositoryId?: { name: string; fullName: string };
  pullRequestId?: { _id: string; title: string; authorUsername: string; htmlUrl: string };
}

export default function ConflictsPage() {
  const { toast } = useToast();
  const [conflicts, setConflicts] = React.useState<ConflictRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [stateFilter, setStateFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/conflicts?page=${page}&state=${stateFilter}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load conflicts");
      setConflicts(json.data.conflicts || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load conflicts");
    } finally {
      setLoading(false);
    }
  }, [page, stateFilter]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function triggerRecheck(prId?: string) {
    if (!prId) return;
    const res = await fetch(`/api/pull-requests/${prId}/recheck`, { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      toast({ title: "Conflict recheck queued", variant: "success" });
      await load();
    } else {
      toast({ title: "Recheck failed", description: json?.error?.message, variant: "error" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Merge Conflicts</h1>
          <p className="text-xs text-slate-500">
            Deterministic conflict reports from GitHub mergeability & isolated Git merge simulations.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={stateFilter} onChange={(e) => { setPage(1); setStateFilter(e.target.value); }}>
            <option value="ALL">All States</option>
            <option value="CONFLICT_DETECTED">Conflict Detected</option>
            <option value="RESOLUTION_REQUIRED">Resolution Required</option>
            <option value="ANALYSIS_PENDING">Analysis Pending</option>
            <option value="ANALYSIS_UNAVAILABLE">Analysis Unavailable</option>
            <option value="RESOLVED">Resolved</option>
            <option value="NO_CONFLICT">No Conflict</option>
          </Select>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : conflicts.length === 0 ? (
        <EmptyState
          icon={<GitMerge className="h-8 w-8" />}
          title="No conflict reports found"
          description="Pull Request conflict analysis results will appear here automatically."
        />
      ) : (
        <div className="space-y-3">
          {conflicts.map((c) => (
            <Card key={c._id}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>
                    {c.pullRequestId?._id ? (
                      <Link href={`/pull-requests/${c.pullRequestId._id}`} className="hover:text-orange-600">
                        {c.repositoryId?.fullName || "Repository"} #{c.prNumber} — {c.pullRequestId.title}
                      </Link>
                    ) : (
                      `${c.repositoryId?.fullName || "Repository"} #${c.prNumber}`
                    )}
                  </CardTitle>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">
                    {c.sourceBranch} → {c.destinationBranch} • @{c.pullRequestId?.authorUsername || "unknown"} • Analyzed {formatDateTime(c.analyzedAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={c.state} />
                  {c.pullRequestId?._id && (
                    <Button variant="outline" size="sm" onClick={() => triggerRecheck(c.pullRequestId?._id)}>
                      Recheck
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <p className="text-slate-700 dark:text-slate-300">{c.diagnostics}</p>
                {c.conflictingFiles?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {c.conflictingFiles.map((f) => (
                      <span
                        key={f.path}
                        className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                      >
                        {f.path} ({f.conflictType})
                      </span>
                    ))}
                  </div>
                )}
                {c.suggestedResolution && (
                  <div className="rounded bg-slate-50 px-3 py-2 text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                    <strong>Resolution:</strong> {c.suggestedResolution}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          <Pagination page={page} totalPages={meta.totalPages} total={meta.total} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
