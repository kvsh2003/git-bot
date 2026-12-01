"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, RefreshCw, Save } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";
import { formatRelativeTime } from "@/utils/format";

export default function RepositoryDetailPage() {
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [repo, setRepo] = React.useState<Record<string, unknown> | null>(null);
  const [prs, setPrs] = React.useState<Array<Record<string, unknown>>>([]);

  const [automationMode, setAutomationMode] = React.useState("MONITORING_ONLY");
  const [automationPaused, setAutomationPaused] = React.useState(false);
  const [aiApproved, setAiApproved] = React.useState(false);
  const [policyStatus, setPolicyStatus] = React.useState("NOT_CONFIGURED");
  const [requiredChecksText, setRequiredChecksText] = React.useState("");
  const [allowedBranchesText, setAllowedBranchesText] = React.useState("main");

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/repositories/${params.id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load repository");
      const r = json.data.repository;
      setRepo(r);
      setPrs(json.data.pullRequests || []);
      setAutomationMode(r.automationMode || "MONITORING_ONLY");
      setAutomationPaused(Boolean(r.automationPaused));
      setAiApproved(Boolean(r.aiDataProcessingApproved));
      setPolicyStatus(r.policyOnboardingStatus || "NOT_CONFIGURED");
      setRequiredChecksText((r.requiredChecks || []).join(", "));
      setAllowedBranchesText((r.allowedDestinationBranches || ["main"]).join(", "));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load repository");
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

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/repositories/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          automationMode,
          automationPaused,
          aiDataProcessingApproved: aiApproved,
          policyOnboardingStatus: policyStatus,
          requiredChecks: requiredChecksText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          allowedDestinationBranches: allowedBranchesText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save repository settings");
      toast({ title: "Repository policy saved", variant: "success" });
      await load();
    } catch (e) {
      toast({
        title: "Save failed",
        description: e instanceof Error ? e.message : "Error",
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSync() {
    const res = await fetch(`/api/repositories/${params.id}/sync`, { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      toast({ title: "Repository sync enqueued", description: `Job ID: ${json.data.jobId}`, variant: "success" });
    } else {
      toast({ title: "Sync failed", description: json?.error?.message, variant: "error" });
    }
  }

  if (loading) return <Skeleton className="h-96" />;
  if (error || !repo) return <ErrorState message={error || "Not found"} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link href="/repositories" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Repositories
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold">{String(repo.fullName)}</h1>
            <StatusBadge status={String(repo.automationMode)} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleSync}>
            <RefreshCw className="h-3.5 w-3.5" /> Sync Repo
          </Button>
          <a href={String(repo.htmlUrl)} target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm">
              GitHub <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </a>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Repository Automation & Policy Configuration</CardTitle>
          <CardDescription>
            Configure automation mode, branch allowlist, required CI check names, and private repo AI processing approval.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Automation Mode</label>
              <Select className="w-full" value={automationMode} onChange={(e) => setAutomationMode(e.target.value)}>
                <option value="MONITORING_ONLY">1. Monitoring Only (Default)</option>
                <option value="CONFLICT_DETECTION_NOTIFY">2. Conflict Detection & Notifications</option>
                <option value="AI_REVIEW_MANUAL_MERGE">3. AI Review & Manual Merge</option>
                <option value="AUTOMATIC_MERGE">4. Automatic Merge (Requires Admin Approval)</option>
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Policy Onboarding Status</label>
              <Select className="w-full" value={policyStatus} onChange={(e) => setPolicyStatus(e.target.value)}>
                <option value="NOT_CONFIGURED">Not Configured</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="CONFIGURED">Configured</option>
                <option value="VERIFIED">Verified</option>
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Allowed Destination Branches (comma-separated)</label>
              <Input value={allowedBranchesText} onChange={(e) => setAllowedBranchesText(e.target.value)} placeholder="main, develop" />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Required CI Check Names (comma-separated)</label>
              <Input value={requiredChecksText} onChange={(e) => setRequiredChecksText(e.target.value)} placeholder="build, test, lint" />
            </div>

            <div className="flex items-center gap-6 md:col-span-2">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={automationPaused} onChange={(e) => setAutomationPaused(e.target.checked)} />
                Pause automation for this repository
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={aiApproved} onChange={(e) => setAiApproved(e.target.checked)} />
                Approve Gemini AI data-processing for private repository code
              </label>
            </div>

            <div className="md:col-span-2">
              <Button type="submit" variant="accent" size="sm" disabled={saving}>
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Configuration"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Pull Requests ({prs.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {prs.length === 0 ? (
            <p className="text-xs text-slate-500">No Pull Requests tracked for this repository yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {prs.map((pr) => (
                <Link
                  key={String(pr._id)}
                  href={`/pull-requests/${String(pr._id)}`}
                  className="flex items-center justify-between py-2.5 text-xs hover:text-orange-600"
                >
                  <div>
                    <span className="font-mono font-semibold">#{String(pr.prNumber)}</span>{" "}
                    <span className="font-medium">{String(pr.title)}</span>
                    <div className="text-[11px] text-slate-500">
                      {String(pr.sourceBranch)} → {String(pr.destinationBranch)} • @{String(pr.authorUsername)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={String(pr.conflictState)} />
                    <StatusBadge status={String(pr.ciStatus)} />
                    <span className="text-[11px] text-slate-400">
                      {formatRelativeTime(String(pr.updatedAt))}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
