"use client";

import * as React from "react";
import {
  Clock,
  Cpu,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Wrench,
  XCircle,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { useToast } from "@/components/shared/toast";
import { formatDateTime, formatRelativeTime } from "@/utils/format";

interface JobRow {
  _id: string;
  type: string;
  status: string;
  priority: number;
  attempts: number;
  maxAttempts: number;
  processor?: string;
  queueTopic?: string;
  publishedToQueue?: boolean;
  durationMs?: number;
  leaseOwner?: string;
  lastError?: string;
  createdAt: string;
}

interface ServerlessTelemetry {
  jobProcessor: "github-actions" | "vercel" | "mongo_worker";
  centralWorkerRepository?: string | null;
  freeTierMode?: boolean;
  vercelEnv: string;
  queueConnected: boolean;
  cronSecretConfigured: boolean;
  lastWebhookProcessedAt: string | null;
  lastReconciliationAt: string | null;
  lastWorkerCompletedAt?: string | null;
  lastDispatchStatus?: string | null;
  runsToday?: number;
  maxDailyRuns?: number;
  avgProcessingMs: number;
  totalRetries: number;
  unpublishedOutbox: number;
  integrations?: {
    githubAppConfigured?: boolean;
    geminiConfigured?: boolean;
    smtpConfigured?: boolean;
    httpEmailConfigured?: boolean;
  };
}

export default function BackgroundJobsPage() {
  const { toast } = useToast();
  const [jobs, setJobs] = React.useState<JobRow[]>([]);
  const [health, setHealth] = React.useState<Record<string, number>>({});
  const [telemetry, setTelemetry] = React.useState<ServerlessTelemetry | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs?page=${page}&status=${statusFilter}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load serverless jobs");
      setJobs(json.data.jobs || []);
      setHealth(json.data.health || {});
      setTelemetry(json.data.telemetry || null);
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

  async function runJobAction(
    action:
      | "retry"
      | "cancel"
      | "recover_stale"
      | "republish_outbox"
      | "run_reconcile"
      | "dispatch_worker",
    jobId?: string
  ) {
    setBusyAction(jobId ? `${action}:${jobId}` : action);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(jobId ? { action, jobId } : { action }),
      });
      const json = await res.json();
      if (res.ok) {
        toast({ title: `Action '${action.replace("_", " ")}' completed`, variant: "success" });
        await load();
      } else {
        toast({ title: "Action failed", description: json?.error?.message, variant: "error" });
      }
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            Serverless Jobs &amp; GitHub Actions Worker
          </h1>
          <p className="text-xs text-slate-500">
            Zero-cost MongoDB job queue processed by bounded GitHub Actions worker runs with coalescing, free-tier budgets, and scheduled recovery.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="RUNNING">Processing</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
            <option value="DEAD_LETTER">Dead Letter</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
          <Button
            variant="accent"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runJobAction("dispatch_worker")}
          >
            <Send className="h-3.5 w-3.5" /> Dispatch Worker
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runJobAction("republish_outbox")}
          >
            <Send className="h-3.5 w-3.5" /> Republish Outbox
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runJobAction("recover_stale")}
          >
            <Wrench className="h-3.5 w-3.5" /> Recover Stale
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runJobAction("run_reconcile")}
          >
            <PlayCircle className="h-3.5 w-3.5" /> Reconcile Now
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* Serverless Runtime & Telemetry Bar */}
      {telemetry && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">Queue Processor</div>
              <div className="mt-1 flex items-center gap-2">
                <StatusBadge status={telemetry.queueConnected ? "HEALTHY" : "UNHEALTHY"} />
                <span className="font-mono text-xs font-semibold">
                  {telemetry.jobProcessor === "github-actions"
                    ? "GitHub Actions"
                    : telemetry.jobProcessor === "vercel"
                      ? "Vercel Queues"
                      : "Local Worker"}{" "}
                  ({telemetry.vercelEnv})
                </span>
              </div>
              {telemetry.jobProcessor === "github-actions" && (
                <div className="mt-1 text-[10px] text-slate-500">
                  Daily runs: {telemetry.runsToday ?? 0}/{telemetry.maxDailyRuns ?? 20}
                  {telemetry.lastDispatchStatus ? ` • ${telemetry.lastDispatchStatus}` : ""}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">Last Webhook / Reconciliation</div>
              <div className="mt-1 text-xs font-medium text-slate-800 dark:text-slate-200">
                Webhook:{" "}
                {telemetry.lastWebhookProcessedAt
                  ? formatRelativeTime(telemetry.lastWebhookProcessedAt)
                  : "Never"}
              </div>
              <div className="text-[11px] text-slate-500">
                Cron:{" "}
                {telemetry.lastReconciliationAt
                  ? formatRelativeTime(telemetry.lastReconciliationAt)
                  : "Never"}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">Avg Duration / Retries</div>
              <div className="mt-1 flex items-center gap-2 font-mono text-sm font-semibold">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                {telemetry.avgProcessingMs > 0 ? `${telemetry.avgProcessingMs}ms` : "—"}
                <span className="text-xs font-normal text-slate-500">
                  ({telemetry.totalRetries} retries)
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">Services Ready</div>
              <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                <span
                  className={
                    telemetry.integrations?.githubAppConfigured
                      ? "text-emerald-600 font-medium"
                      : "text-slate-400"
                  }
                >
                  GitHub {telemetry.integrations?.githubAppConfigured ? "●" : "○"}
                </span>
                <span
                  className={
                    telemetry.integrations?.geminiConfigured
                      ? "text-emerald-600 font-medium"
                      : "text-slate-400"
                  }
                >
                  Gemini {telemetry.integrations?.geminiConfigured ? "●" : "○"}
                </span>
                <span
                  className={
                    telemetry.integrations?.smtpConfigured ||
                    telemetry.integrations?.httpEmailConfigured
                      ? "text-emerald-600 font-medium"
                      : "text-slate-400"
                  }
                >
                  Email{" "}
                  {telemetry.integrations?.smtpConfigured ||
                  telemetry.integrations?.httpEmailConfigured
                    ? "●"
                    : "○"}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
        {[
          { key: "PENDING", label: "Pending" },
          { key: "RUNNING", label: "Processing" },
          { key: "COMPLETED", label: "Completed" },
          { key: "FAILED", label: "Failed" },
          { key: "DEAD_LETTER", label: "Dead Letter" },
          { key: "UNPUBLISHED_OUTBOX", label: "Outbox Backlog" },
        ].map((item) => (
          <Card key={item.key}>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-slate-500">{item.label}</div>
              <div className="mt-1 font-mono text-lg font-semibold">
                {health[item.key] ?? 0}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={<Cpu className="h-8 w-8" />}
          title="No serverless jobs recorded"
          description="Incoming GitHub webhooks, PR conflict checks, Gemini reviews, and merge evaluations will appear here."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Job &amp; Topic</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Attempts / Duration</th>
                  <th className="px-4 py-3">Function / Error Log</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {jobs.map((j) => (
                  <tr key={j._id}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] font-semibold">{j.type}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {j.queueTopic || "mongo"} •{" "}
                        {j.publishedToQueue ? "published" : "outbox"}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={j.status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      <div>
                        {j.attempts} / {j.maxAttempts}
                      </div>
                      {typeof j.durationMs === "number" && (
                        <div className="text-[10px] text-slate-400">{j.durationMs}ms</div>
                      )}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-[11px] text-slate-500">
                      {j.lastError ? (
                        <span className="text-red-600 dark:text-red-400">{j.lastError}</span>
                      ) : (
                        j.leaseOwner || "—"
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(j.createdAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {(j.status === "FAILED" || j.status === "DEAD_LETTER") && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyAction !== null}
                            onClick={() => runJobAction("retry", j._id)}
                          >
                            <RotateCcw className="h-3 w-3" /> Retry
                          </Button>
                        )}
                        {j.status === "PENDING" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyAction !== null}
                            onClick={() => runJobAction("cancel", j._id)}
                          >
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
          <Pagination
            page={page}
            totalPages={meta.totalPages}
            total={meta.total}
            onPageChange={setPage}
          />
        </Card>
      )}
    </div>
  );
}
