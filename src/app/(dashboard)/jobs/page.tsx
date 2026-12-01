"use client";

import * as React from "react";
import { Cpu, RefreshCw, RotateCcw, Wrench, XCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { useToast } from "@/components/shared/toast";
import { formatDateTime } from "@/utils/format";

interface JobRow {
  _id: string;
  type: string;
  status: string;
  priority: number;
  attempts: number;
  maxAttempts: number;
  leaseOwner?: string;
  lastError?: string;
  createdAt: string;
}

export default function BackgroundJobsPage() {
  const { toast } = useToast();
  const [jobs, setJobs] = React.useState<JobRow[]>([]);
  const [health, setHealth] = React.useState<Record<string, number>>({});
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs?page=${page}&status=${statusFilter}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load background jobs");
      setJobs(json.data.jobs || []);
      setHealth(json.data.health || {});
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load jobs");
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function runJobAction(action: "retry" | "cancel" | "recover_stale", jobId?: string) {
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(jobId ? { action, jobId } : { action }),
    });
    const json = await res.json();
    if (res.ok) {
      toast({ title: `Job action '${action}' completed`, variant: "success" });
      await load();
    } else {
      toast({ title: "Action failed", description: json?.error?.message, variant: "error" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Background Jobs (MongoDB Queue)</h1>
          <p className="text-xs text-slate-500">
            Durable atomic-lease job queue with exponential backoff, stale-lease recovery, and dead-letter management.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}>
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="RUNNING">Running</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
            <option value="DEAD_LETTER">Dead Letter</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
          <Button variant="outline" size="sm" onClick={() => runJobAction("recover_stale")}>
            <Wrench className="h-3.5 w-3.5" /> Recover Stale
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {["PENDING", "RUNNING", "COMPLETED", "FAILED", "DEAD_LETTER"].map((k) => (
          <Card key={k}>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">{k.replace("_", " ")}</div>
              <div className="mt-1 font-mono text-lg font-semibold">{health[k] ?? 0}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : jobs.length === 0 ? (
        <EmptyState icon={<Cpu className="h-8 w-8" />} title="No background jobs" description="Queued webhook, conflict, AI review, and merge jobs will appear here." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Attempts</th>
                  <th className="px-4 py-3">Lease / Error</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {jobs.map((j) => (
                  <tr key={j._id}>
                    <td className="px-4 py-3 font-mono text-[11px] font-semibold">{j.type}</td>
                    <td className="px-4 py-3"><StatusBadge status={j.status} /></td>
                    <td className="px-4 py-3 font-mono">{j.attempts} / {j.maxAttempts}</td>
                    <td className="px-4 py-3 max-w-xs truncate text-[11px] text-slate-500">
                      {j.lastError || j.leaseOwner || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(j.createdAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {(j.status === "FAILED" || j.status === "DEAD_LETTER") && (
                          <Button variant="outline" size="sm" onClick={() => runJobAction("retry", j._id)}>
                            <RotateCcw className="h-3 w-3" /> Retry
                          </Button>
                        )}
                        {j.status === "PENDING" && (
                          <Button variant="outline" size="sm" onClick={() => runJobAction("cancel", j._id)}>
                            <XCircle className="h-3 w-3" /> Cancel
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={meta.totalPages} total={meta.total} onPageChange={setPage} />
        </Card>
      )}
    </div>
  );
}
