"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, GitMerge, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";
import { formatDateTime } from "@/utils/format";

export default function PullRequestDetailPage() {
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [payload, setPayload] = React.useState<Record<string, unknown> | null>(null);
  const [mergeConfirmOpen, setMergeConfirmOpen] = React.useState(false);
  const [merging, setMerging] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/pull-requests/${params.id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load Pull Request");
      setPayload(json.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Pull Request");
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function handleRecheck() {
    const res = await fetch(`/api/pull-requests/${params.id}/recheck`, { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      toast({ title: "Recheck queued", description: "Pull Request re-analysis and conflict detection started.", variant: "success" });
      await load();
    } else {
      toast({ title: "Recheck failed", description: json?.error?.message, variant: "error" });
    }
  }

  async function handleSafeMerge() {
    setMerging(true);
    try {
      const pr = payload?.pullRequest as { headSha?: string } | undefined;
      const res = await fetch(`/api/pull-requests/${params.id}/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedHeadSha: pr?.headSha }),
      });
      const json = await res.json();
      if (res.ok && json.data?.merged) {
        toast({ title: "Pull Request merged safely", description: `Commit: ${json.data.mergeCommitSha}`, variant: "success" });
      } else {
        toast({ title: "Merge blocked or failed", description: json.data?.error || json?.error?.message, variant: "error" });
      }
      setMergeConfirmOpen(false);
      await load();
    } finally {
      setMerging(false);
    }
  }

  if (loading) return <Skeleton className="h-96" />;
  if (error || !payload) return <ErrorState message={error || "Not found"} onRetry={load} />;

  const pr = payload.pullRequest as Record<string, unknown>;
  const repo = pr.repositoryId as { name?: string; fullName?: string } | undefined;
  const conflicts = (payload.conflictReports as Array<Record<string, unknown>>) || [];
  const aiReviews = (payload.aiReviews as Array<Record<string, unknown>>) || [];
  const securityFindings = (payload.securityFindings as Array<Record<string, unknown>>) || [];
  const timeline = (payload.timeline as Array<Record<string, unknown>>) || [];
  const changedFiles = (pr.changedFiles as Array<Record<string, unknown>>) || [];
  const checks = (pr.checks as Array<Record<string, unknown>>) || [];
  const blockReasons = (pr.mergeBlockReasons as string[]) || [];

  const latestConflict = conflicts[0];
  const latestAi = aiReviews[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link href="/pull-requests" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Pull Requests
          </Link>
          <h1 className="text-xl font-semibold">
            {repo?.fullName} #{String(pr.prNumber)}: {String(pr.title)}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Author: @{String(pr.authorUsername)}</span>
            <span>•</span>
            <code className="font-mono">
              {String(pr.sourceBranch)} → {String(pr.destinationBranch)}
            </code>
            <span>•</span>
            <code className="font-mono">HEAD {String(pr.headSha).slice(0, 7)}</code>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleRecheck}>
            <RefreshCw className="h-3.5 w-3.5" /> Request Recheck
          </Button>
          {pr.state === "open" && (
            <Button variant="accent" size="sm" onClick={() => setMergeConfirmOpen(true)}>
              <GitMerge className="h-3.5 w-3.5" /> Safe Merge
            </Button>
          )}
          <a href={String(pr.htmlUrl)} target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm">
              GitHub <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </a>
        </div>
      </div>

      {/* Status Summary Row */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Card><CardContent className="p-3.5"><div className="text-[11px] text-slate-500">Conflict State</div><div className="mt-1"><StatusBadge status={String(pr.conflictState)} /></div></CardContent></Card>
        <Card><CardContent className="p-3.5"><div className="text-[11px] text-slate-500">CI Checks</div><div className="mt-1"><StatusBadge status={String(pr.ciStatus)} /></div></CardContent></Card>
        <Card><CardContent className="p-3.5"><div className="text-[11px] text-slate-500">Reviews</div><div className="mt-1"><StatusBadge status={String(pr.reviewStatus)} /></div></CardContent></Card>
        <Card><CardContent className="p-3.5"><div className="text-[11px] text-slate-500">Security</div><div className="mt-1"><StatusBadge status={String(pr.securityStatus)} /></div></CardContent></Card>
        <Card><CardContent className="p-3.5"><div className="text-[11px] text-slate-500">Merge Eligibility</div><div className="mt-1"><StatusBadge status={String(pr.mergeEligibility)} /></div></CardContent></Card>
      </div>

      {blockReasons.length > 0 && (
        <Card className="border-amber-200 dark:border-amber-900/60">
          <CardHeader>
            <CardTitle>Policy Evaluation Notes</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700 dark:text-slate-300">
              {blockReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Conflict Analysis */}
        <Card>
          <CardHeader>
            <CardTitle>Deterministic Conflict Analysis</CardTitle>
            <CardDescription>Computed from GitHub mergeability & isolated Git merge simulation</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {latestConflict ? (
              <>
                <p className="text-slate-700 dark:text-slate-300">{String(latestConflict.diagnostics)}</p>
                {Array.isArray(latestConflict.conflictingFiles) &&
                  latestConflict.conflictingFiles.length > 0 && (
                    <div>
                      <div className="mb-1 font-semibold text-red-600">Conflicting Files</div>
                      <ul className="space-y-1 font-mono text-[11px]">
                        {(latestConflict.conflictingFiles as Array<{ path: string; conflictType: string }>).map((f) => (
                          <li key={f.path} className="rounded bg-red-50 px-2 py-1 text-red-800 dark:bg-red-950/40 dark:text-red-300">
                            {f.path} ({f.conflictType})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                <div className="rounded-md bg-slate-50 p-3 dark:bg-slate-950">
                  <div className="font-semibold">Recommended Resolution</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400">
                    {String(latestConflict.suggestedResolution)}
                  </p>
                </div>
              </>
            ) : (
              <p className="text-slate-500">No conflict analysis report yet.</p>
            )}
          </CardContent>
        </Card>

        {/* AI Review */}
        <Card>
          <CardHeader>
            <CardTitle>Gemini AI Code Review (Advisory)</CardTitle>
            <CardDescription>Structured JSON review validated against changed diff files</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {latestAi ? (
              <>
                <div className="flex items-center justify-between">
                  <StatusBadge status={String(latestAi.riskLevel)} />
                  <span className="font-mono text-xs font-semibold">
                    Score: {String(latestAi.reviewScore)}/100 • {String(latestAi.modelName)}
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300">{String(latestAi.summary)}</p>
                {Array.isArray(latestAi.findings) && latestAi.findings.length > 0 && (
                  <div className="space-y-2">
                    {(latestAi.findings as Array<Record<string, unknown>>).map((f, idx) => (
                      <div key={idx} className="rounded-md border border-slate-200 p-2.5 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{String(f.title)}</span>
                          <StatusBadge status={String(f.severity)} />
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {String(f.file)}:{String(f.line)}
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{String(f.recommendation)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-slate-500">AI review has not run for this Pull Request.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* CI Checks & Changed Files */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>CI / Status Checks ({checks.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {checks.length === 0 ? (
              <p className="text-slate-500">No external CI checks reported for this commit (Not Configured).</p>
            ) : (
              checks.map((c, i) => (
                <div key={i} className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 dark:border-slate-800">
                  <span className="font-medium">{String(c.name)}</span>
                  <StatusBadge status={String(c.conclusion || c.status)} />
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Changed Files ({changedFiles.length})</CardTitle>
          </CardHeader>
          <CardContent className="max-h-64 space-y-1.5 overflow-y-auto text-xs">
            {changedFiles.map((f, i) => (
              <div key={i} className="flex items-center justify-between font-mono text-[11px]">
                <span className="truncate">{String(f.filename)}</span>
                <span className="shrink-0">
                  <span className="text-emerald-600">+{String(f.additions)}</span>{" "}
                  <span className="text-red-600">-{String(f.deletions)}</span>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Security Findings & Event Timeline */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Security Findings ({securityFindings.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {securityFindings.length === 0 ? (
              <p className="text-slate-500">No security findings detected.</p>
            ) : (
              securityFindings.map((s) => (
                <div key={String(s._id)} className="rounded border border-slate-200 p-2.5 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{String(s.title)}</span>
                    <div className="flex gap-1">
                      <StatusBadge status={String(s.source)} />
                      <StatusBadge status={String(s.severity)} />
                    </div>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">
                    {String(s.file)}:{String(s.line)}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Event Timeline</CardTitle>
          </CardHeader>
          <CardContent className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {timeline.length === 0 ? (
              <p className="text-slate-500">No events recorded yet.</p>
            ) : (
              timeline.map((t) => (
                <div key={String(t._id)} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
                  <div>
                    <div className="font-medium">{String(t.title)}</div>
                    <div className="text-[11px] text-slate-500">{String(t.description)}</div>
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-400">
                    {formatDateTime(String(t.createdAt))}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={mergeConfirmOpen}
        title="Confirm Policy-Verified Safe Merge"
        description={`Kaishi AI DevOps will fetch fresh GitHub state, verify HEAD SHA (${String(pr.headSha).slice(0, 7)}), re-evaluate all policies, and merge only if all gates pass.`}
        confirmLabel="Execute Safe Merge"
        loading={merging}
        onCancel={() => setMergeConfirmOpen(false)}
        onConfirm={handleSafeMerge}
      />
    </div>
  );
}
