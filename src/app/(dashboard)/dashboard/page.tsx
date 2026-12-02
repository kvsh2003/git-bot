"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  FolderGit2,
  GitMerge,
  GitPullRequest,
  Mail,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import {
  DailyPrActivityChart,
  SimpleBarChart,
  WeeklyMergeRateChart,
} from "@/components/charts/analytics-charts";
import { FreeTierUsagePanel } from "@/components/dashboard/free-tier-usage-panel";
import { formatRelativeTime } from "@/utils/format";

interface DashboardPayload {
  overview: {
    kpis: {
      connectedOrganizations: number;
      totalRepositories: number;
      activeRepositories: number;
      openPullRequests: number;
      pendingReviews: number;
      conflictedPullRequests: number;
      mergedPullRequests: number;
      autoMergedPullRequests: number;
      failedCiChecks: number;
      openSecurityFindings: number;
      activeDevelopers: number;
      aiReviewsCount: number;
      aiTokensUsed: number;
      aiEstimatedCostUsd: number;
    };
    emailStats: Record<string, number>;
    queueHealth: Record<string, number>;
    githubRateLimit: { limit: number; remaining: number; resetAt: string } | null;
    systemStatus: {
      emergencyKillSwitch: boolean;
      globalAutomationEnabled: boolean;
      jobProcessor?: "github-actions" | "vercel" | "mongo_worker";
      queueConnected?: boolean;
      vercelEnv?: string;
      lastWebhookProcessedAt?: string | null;
      lastReconciliationAt?: string | null;
      avgProcessingMs?: number;
      totalRetries?: number;
      unpublishedOutbox?: number;
      workerHeartbeatAt: string | null;
      workerAlive: boolean;
    };
    recentActivities: Array<{
      _id: string;
      category: string;
      severity: string;
      title: string;
      description: string;
      createdAt: string;
    }>;
    urgentIssues: {
      conflicts: Array<{
        _id: string;
        prNumber: number;
        title: string;
        authorUsername: string;
        conflictState: string;
        repositoryId?: { name: string; fullName: string };
      }>;
      security: Array<{
        _id: string;
        title: string;
        severity: string;
        source: string;
        file: string;
        repositoryId?: { name: string };
      }>;
    };
  };
  series: {
    dailyPrActivity: Array<{ date: string; opened: number; merged: number; conflicted: number }>;
    weeklyMerges: Array<{ week: string; total: number; succeeded: number; successRate: number }>;
    aiTokenUsage: Array<{ date: string; tokens: number; costUsd: number }>;
    repoActivity: Array<{ name: string; prs: number; merged: number }>;
  };
}

export default function DashboardPage() {
  const [data, setData] = React.useState<DashboardPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/analytics?days=30");
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load dashboard");
      setData(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <ErrorState message={error || "No data"} onRetry={load} />;
  }

  const { kpis, queueHealth, emailStats, systemStatus, githubRateLimit, recentActivities, urgentIssues } =
    data.overview;

  const statCards = [
    { label: "Connected Orgs", value: kpis.connectedOrganizations, icon: Building2, href: "/organizations" },
    { label: "Active Repositories", value: `${kpis.activeRepositories} / ${kpis.totalRepositories}`, icon: FolderGit2, href: "/repositories" },
    { label: "Open Pull Requests", value: kpis.openPullRequests, icon: GitPullRequest, href: "/pull-requests" },
    { label: "Conflicted PRs", value: kpis.conflictedPullRequests, icon: GitMerge, href: "/conflicts", highlight: kpis.conflictedPullRequests > 0 },
    { label: "Merged (Auto / Total)", value: `${kpis.autoMergedPullRequests} / ${kpis.mergedPullRequests}`, icon: CheckCircle2, href: "/pull-requests?state=merged" },
    { label: "Failed CI Checks", value: kpis.failedCiChecks, icon: AlertTriangle, href: "/pull-requests", highlight: kpis.failedCiChecks > 0 },
    { label: "Open Security Findings", value: kpis.openSecurityFindings, icon: ShieldAlert, href: "/security", highlight: kpis.openSecurityFindings > 0 },
    { label: "AI Reviews / Tokens", value: `${kpis.aiReviewsCount} (${kpis.aiTokensUsed.toLocaleString()})`, icon: Sparkles, href: "/ai-reviews" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Operations Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live database metrics across connected GitHub App installations, PR pipelines, and zero-cost serverless workers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Link href="/integrations">
            <Button variant="accent" size="sm">
              Connect GitHub App
            </Button>
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((s) => {
          const Icon = s.icon;
          return (
            <Link key={s.label} href={s.href}>
              <Card className="transition-colors hover:border-slate-300 dark:hover:border-slate-700">
                <CardContent className="flex items-center justify-between p-4">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{s.label}</div>
                    <div
                      className={`mt-1 text-xl font-semibold tracking-tight ${
                        s.highlight ? "text-orange-600 dark:text-orange-400" : "text-slate-900 dark:text-slate-100"
                      }`}
                    >
                      {s.value}
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-100 bg-slate-50 p-2 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <Icon className="h-4 w-4" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Live Serverless & System Status Bar */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-4">
        <Link href="/jobs">
          <Card className="transition-colors hover:border-slate-300 dark:hover:border-slate-700">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <div className="text-xs text-slate-500">
                  {systemStatus.jobProcessor === "github-actions"
                    ? "GitHub Actions Worker"
                    : systemStatus.jobProcessor === "vercel"
                      ? "Serverless Queues (Vercel)"
                      : "Background Worker"}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs font-medium">
                  <StatusBadge
                    status={
                      systemStatus.jobProcessor === "github-actions" ||
                      systemStatus.jobProcessor === "vercel"
                        ? systemStatus.queueConnected
                          ? "HEALTHY"
                          : "UNHEALTHY"
                        : systemStatus.workerAlive
                          ? "HEALTHY"
                          : "UNHEALTHY"
                    }
                  />
                  <span className="text-slate-500">
                    {systemStatus.lastWebhookProcessedAt
                      ? `Webhook ${formatRelativeTime(systemStatus.lastWebhookProcessedAt)}`
                      : systemStatus.lastReconciliationAt
                        ? `Cron ${formatRelativeTime(systemStatus.lastReconciliationAt)}`
                        : "Event-driven"}
                  </span>
                </div>
              </div>
              <Cpu className="h-4 w-4 text-slate-400" />
            </CardContent>
          </Card>
        </Link>

        <Link href="/jobs">
          <Card className="transition-colors hover:border-slate-300 dark:hover:border-slate-700">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <div className="text-xs text-slate-500">Queue (Pending / Active / DLQ)</div>
                <div className="mt-1 font-mono text-sm font-semibold">
                  {queueHealth.PENDING ?? 0} / {queueHealth.RUNNING ?? 0} /{" "}
                  <span className={queueHealth.DEAD_LETTER ? "text-red-600" : ""}>
                    {queueHealth.DEAD_LETTER ?? 0}
                  </span>
                  {typeof systemStatus.avgProcessingMs === "number" &&
                    systemStatus.avgProcessingMs > 0 && (
                      <span className="ml-2 text-[11px] font-normal text-slate-500">
                        ~{systemStatus.avgProcessingMs}ms
                      </span>
                    )}
                </div>
              </div>
              <Activity className="h-4 w-4 text-slate-400" />
            </CardContent>
          </Card>
        </Link>

        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <div className="text-xs text-slate-500">Emails (Sent / Failed)</div>
              <div className="mt-1 font-mono text-sm font-semibold">
                {emailStats.SENT ?? 0} / {emailStats.FAILED ?? 0}
              </div>
            </div>
            <Mail className="h-4 w-4 text-slate-400" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <div className="text-xs text-slate-500">GitHub API Rate Limit</div>
              <div className="mt-1 font-mono text-sm font-semibold">
                {githubRateLimit
                  ? `${githubRateLimit.remaining.toLocaleString()} / ${githubRateLimit.limit.toLocaleString()}`
                  : "Not connected"}
              </div>
            </div>
            <Users className="h-4 w-4 text-slate-400" />
          </CardContent>
        </Card>
      </div>

      {/* Free Tier Usage & Guardrails */}
      <FreeTierUsagePanel />

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Daily Pull Request Activity (30d)</CardTitle>
            <CardDescription>Opened, merged, and conflicted PR counts from MongoDB</CardDescription>
          </CardHeader>
          <CardContent>
            <DailyPrActivityChart data={data.series.dailyPrActivity} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Weekly Merge Success Rate</CardTitle>
            <CardDescription>Percentage of merge executions completed cleanly</CardDescription>
          </CardHeader>
          <CardContent>
            <WeeklyMergeRateChart data={data.series.weeklyMerges} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>AI Token Usage</CardTitle>
            <CardDescription>
              Daily Gemini token consumption (Est. total cost: ${kpis.aiEstimatedCostUsd.toFixed(4)})
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SimpleBarChart
              data={data.series.aiTokenUsage}
              xKey="date"
              yKey="tokens"
              label="Tokens"
              color="#f97316"
              emptyMessage="No Gemini AI reviews executed yet."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Repository Activity</CardTitle>
            <CardDescription>Most active repositories by Pull Request volume</CardDescription>
          </CardHeader>
          <CardContent>
            <SimpleBarChart
              data={data.series.repoActivity}
              xKey="name"
              yKey="prs"
              label="PRs"
              color="#0ea5e9"
              emptyMessage="No repository Pull Requests recorded yet."
            />
          </CardContent>
        </Card>
      </div>

      {/* Urgent Issues & Recent Activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Urgent Attention Required</CardTitle>
            <CardDescription>Active merge conflicts and high-severity security findings</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {urgentIssues.conflicts.length === 0 && urgentIssues.security.length === 0 ? (
              <EmptyState
                title="All clear"
                description="No active merge conflicts or high/critical security findings require immediate intervention."
              />
            ) : (
              <>
                {urgentIssues.conflicts.map((c) => (
                  <Link
                    key={c._id}
                    href={`/pull-requests/${c._id}`}
                    className="flex items-center justify-between rounded-md border border-slate-200 p-3 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">
                        {c.repositoryId?.name || "Repo"} #{c.prNumber}: {c.title}
                      </div>
                      <div className="text-[11px] text-slate-500">Author: @{c.authorUsername}</div>
                    </div>
                    <StatusBadge status={c.conflictState} />
                  </Link>
                ))}
                {urgentIssues.security.map((f) => (
                  <Link
                    key={f._id}
                    href="/security"
                    className="flex items-center justify-between rounded-md border border-slate-200 p-3 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{f.title}</div>
                      <div className="truncate font-mono text-[11px] text-slate-500">
                        {f.repositoryId?.name} • {f.file}
                      </div>
                    </div>
                    <StatusBadge status={f.severity} />
                  </Link>
                ))}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Recent Platform Activity</CardTitle>
              <CardDescription>Latest webhook, conflict, review, and merge events</CardDescription>
            </div>
            <Link href="/activity" className="text-xs font-medium text-orange-600 hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {recentActivities.length === 0 ? (
              <EmptyState
                title="No activity yet"
                description="Connect a GitHub App installation and open a Pull Request to see real-time automation events."
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentActivities.slice(0, 7).map((act) => (
                  <div key={act._id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {act.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {act.description}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {formatRelativeTime(act.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
