"use client";

import * as React from "react";
import { OctagonAlert, Pencil, Plus, Power, Sliders, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";

interface RuleRow {
  _id: string;
  name: string;
  scope: "GLOBAL" | "ORGANIZATION" | "REPOSITORY";
  organizationId?: { _id: string; name: string } | string;
  repositoryId?: { _id: string; name: string; fullName?: string } | string;
  enabled: boolean;
  automationMode: string;
  allowedDestinationBranches: string[];
  requiredChecks: string[];
  requiredApprovals: number;
  requireAiReview: boolean;
  blockOnSecuritySeverity: string;
  allowedMergeMethods: string[];
  maxPrChangedFiles?: number;
  maxPrChangedLines?: number;
  autoMergeApprovedByAdmin: boolean;
  version: number;
}

export default function AutomationRulesPage() {
  const { toast } = useToast();
  const [rules, setRules] = React.useState<RuleRow[]>([]);
  const [orgs, setOrgs] = React.useState<Array<{ _id: string; name: string }>>([]);
  const [repos, setRepos] = React.useState<Array<{ _id: string; fullName: string; organizationId?: { _id: string } | string }>>([]);
  const [killSwitch, setKillSwitch] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [confirmKillOpen, setConfirmKillOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<RuleRow | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [showForm, setShowForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);

  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState<"GLOBAL" | "ORGANIZATION" | "REPOSITORY">("GLOBAL");
  const [organizationId, setOrganizationId] = React.useState("");
  const [repositoryId, setRepositoryId] = React.useState("");
  const [enabled, setEnabled] = React.useState(true);
  const [mode, setMode] = React.useState("MONITORING_ONLY");
  const [branches, setBranches] = React.useState("main");
  const [checks, setChecks] = React.useState("build, test");
  const [approvals, setApprovals] = React.useState(1);
  const [securitySeverity, setSecuritySeverity] = React.useState("HIGH");
  const [mergeMethod, setMergeMethod] = React.useState("squash");
  const [maxFiles, setMaxFiles] = React.useState(100);
  const [maxLines, setMaxLines] = React.useState(2500);
  const [requireAi, setRequireAi] = React.useState(false);
  const [autoMergeApproved, setAutoMergeApproved] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const [rulesRes, orgsRes, reposRes] = await Promise.all([
        fetch("/api/automation"),
        fetch("/api/organizations"),
        fetch("/api/repositories?limit=100"),
      ]);
      const json = await rulesRes.json();
      const orgsJson = await orgsRes.json().catch(() => ({}));
      const reposJson = await reposRes.json().catch(() => ({}));
      if (!rulesRes.ok) throw new Error(json?.error?.message || "Failed to load rules");
      setRules(json.data.rules || []);
      setKillSwitch(Boolean(json.data.emergencyKillSwitch));
      setOrgs(orgsJson.data?.organizations || []);
      setRepos(reposJson.data?.repositories || []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load rules");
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

  function openCreateForm() {
    setEditingId(null);
    setName("");
    setScope("GLOBAL");
    setOrganizationId(orgs[0]?._id || "");
    setRepositoryId(repos[0]?._id || "");
    setEnabled(true);
    setMode("MONITORING_ONLY");
    setBranches("main");
    setChecks("build, test");
    setApprovals(1);
    setSecuritySeverity("HIGH");
    setMergeMethod("squash");
    setMaxFiles(100);
    setMaxLines(2500);
    setRequireAi(false);
    setAutoMergeApproved(false);
    setShowForm(true);
  }

  function openEditForm(r: RuleRow) {
    setEditingId(r._id);
    setName(r.name);
    setScope(r.scope);
    const orgId =
      typeof r.organizationId === "object" && r.organizationId
        ? r.organizationId._id
        : typeof r.organizationId === "string"
          ? r.organizationId
          : orgs[0]?._id || "";
    const repoId =
      typeof r.repositoryId === "object" && r.repositoryId
        ? r.repositoryId._id
        : typeof r.repositoryId === "string"
          ? r.repositoryId
          : repos[0]?._id || "";
    setOrganizationId(orgId);
    setRepositoryId(repoId);
    setEnabled(Boolean(r.enabled));
    setMode(r.automationMode || "MONITORING_ONLY");
    setBranches((r.allowedDestinationBranches || ["main"]).join(", "));
    setChecks((r.requiredChecks || []).join(", "));
    setApprovals(r.requiredApprovals ?? 1);
    setSecuritySeverity(r.blockOnSecuritySeverity || "HIGH");
    setMergeMethod(r.allowedMergeMethods?.[0] || "squash");
    setMaxFiles(r.maxPrChangedFiles ?? 100);
    setMaxLines(r.maxPrChangedLines ?? 2500);
    setRequireAi(Boolean(r.requireAiReview));
    setAutoMergeApproved(Boolean(r.autoMergeApprovedByAdmin));
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
  }

  async function toggleKillSwitch() {
    const nextState = !killSwitch;
    const res = await fetch("/api/automation", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        emergencyKillSwitch: nextState,
        reason: nextState
          ? "Activated manually from Automation Rules dashboard"
          : "Deactivated by Super Admin",
      }),
    });
    const json = await res.json();
    if (res.ok) {
      setKillSwitch(nextState);
      toast({
        title: nextState ? "Emergency Kill Switch ACTIVATED" : "Emergency Kill Switch deactivated",
        variant: nextState ? "error" : "success",
      });
    } else {
      toast({ title: "Permission denied or error", description: json?.error?.message, variant: "error" });
    }
    setConfirmKillOpen(false);
  }

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingId ? { _id: editingId } : {}),
          name,
          scope,
          organizationId: scope !== "GLOBAL" ? organizationId || undefined : undefined,
          repositoryId: scope === "REPOSITORY" ? repositoryId || undefined : undefined,
          enabled,
          automationMode: mode,
          allowedDestinationBranches: branches.split(",").map((s) => s.trim()).filter(Boolean),
          requiredChecks: checks.split(",").map((s) => s.trim()).filter(Boolean),
          requiredApprovals: Number(approvals),
          blockOnSecuritySeverity: securitySeverity,
          allowedMergeMethods: [mergeMethod],
          maxPrChangedFiles: Number(maxFiles),
          maxPrChangedLines: Number(maxLines),
          requireAiReview: requireAi,
          autoMergeApprovedByAdmin: autoMergeApproved,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        toast({
          title: editingId ? "Automation rule updated" : "Automation rule created",
          variant: "success",
        });
        closeForm();
        await load();
      } else {
        toast({ title: "Failed to save rule", description: json?.error?.message, variant: "error" });
      }
    } finally {
      setSaving(false);
    }
  }

  async function toggleRuleEnabled(r: RuleRow) {
    const orgId =
      typeof r.organizationId === "object" && r.organizationId
        ? r.organizationId._id
        : typeof r.organizationId === "string"
          ? r.organizationId
          : undefined;
    const repoId =
      typeof r.repositoryId === "object" && r.repositoryId
        ? r.repositoryId._id
        : typeof r.repositoryId === "string"
          ? r.repositoryId
          : undefined;

    const res = await fetch("/api/automation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        _id: r._id,
        name: r.name,
        scope: r.scope,
        organizationId: orgId,
        repositoryId: repoId,
        enabled: !r.enabled,
        automationMode: r.automationMode,
        allowedDestinationBranches: r.allowedDestinationBranches,
        requiredChecks: r.requiredChecks,
        requiredApprovals: r.requiredApprovals,
        blockOnSecuritySeverity: r.blockOnSecuritySeverity,
        allowedMergeMethods: r.allowedMergeMethods?.length ? r.allowedMergeMethods : ["squash"],
        maxPrChangedFiles: r.maxPrChangedFiles ?? 100,
        maxPrChangedLines: r.maxPrChangedLines ?? 2500,
        requireAiReview: r.requireAiReview,
        autoMergeApprovedByAdmin: r.autoMergeApprovedByAdmin,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      toast({
        title: !r.enabled ? "Rule enabled" : "Rule disabled",
        description: r.name,
        variant: "success",
      });
      await load();
    } else {
      toast({ title: "Toggle failed", description: json?.error?.message, variant: "error" });
    }
  }

  async function loadUniversalPresets() {
    const res = await fetch("/api/automation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ensure_defaults" }),
    });
    const json = await res.json();
    if (res.ok) {
      toast({
        title: "Universal presets loaded",
        description: `Created ${json.data.createdCount} preset rule(s) (${json.data.existingCount} already existed).`,
        variant: "success",
      });
      await load();
    } else {
      toast({ title: "Failed to load presets", description: json?.error?.message, variant: "error" });
    }
  }

  async function confirmDeleteRule() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/automation?id=${encodeURIComponent(deleteTarget._id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (res.ok) {
        toast({ title: "Automation rule deleted", description: deleteTarget.name, variant: "success" });
        setDeleteTarget(null);
        await load();
      } else {
        toast({ title: "Delete failed", description: json?.error?.message, variant: "error" });
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Automation Rules & Kill Switch</h1>
          <p className="text-xs text-slate-500">
            Create, edit, enable/disable, or delete global, organization, and repository automation policy rules.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadUniversalPresets}>
            Load Universal Presets
          </Button>
          <Button variant="accent" size="sm" onClick={openCreateForm}>
            <Plus className="h-3.5 w-3.5" /> New Policy Rule
          </Button>
          <Button
            variant={killSwitch ? "outline" : "destructive"}
            size="sm"
            onClick={() => setConfirmKillOpen(true)}
          >
            <OctagonAlert className="h-3.5 w-3.5" />
            {killSwitch ? "Deactivate Emergency Stop" : "Emergency Kill Switch"}
          </Button>
        </div>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingId ? "Edit Automation Policy Rule" : "Create Automation Policy Rule"}
            </CardTitle>
            <CardDescription>
              All repositories default to Monitoring Only unless explicitly elevated.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveRule} className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">Rule Name</label>
                <Input
                  required
                  placeholder="Rule Name (e.g. Production Main Policy)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Scope</label>
                <Select
                  className="w-full"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as "GLOBAL" | "ORGANIZATION" | "REPOSITORY")}
                >
                  <option value="GLOBAL">Global Default</option>
                  <option value="ORGANIZATION">Organization Scope</option>
                  <option value="REPOSITORY">Repository Scope</option>
                </Select>
              </div>

              {scope !== "GLOBAL" && (
                <div>
                  <label className="mb-1 block text-xs font-medium">Organization</label>
                  <Select
                    className="w-full"
                    value={organizationId}
                    onChange={(e) => setOrganizationId(e.target.value)}
                    required
                  >
                    <option value="">Select Organization</option>
                    {orgs.map((o) => (
                      <option key={o._id} value={o._id}>{o.name}</option>
                    ))}
                  </Select>
                </div>
              )}

              {scope === "REPOSITORY" && (
                <div>
                  <label className="mb-1 block text-xs font-medium">Repository</label>
                  <Select
                    className="w-full"
                    value={repositoryId}
                    onChange={(e) => setRepositoryId(e.target.value)}
                    required
                  >
                    <option value="">Select Repository</option>
                    {repos.map((r) => (
                      <option key={r._id} value={r._id}>{r.fullName}</option>
                    ))}
                  </Select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium">Automation Mode</label>
                <Select className="w-full" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="MONITORING_ONLY">1. Monitoring Only</option>
                  <option value="CONFLICT_DETECTION_NOTIFY">2. Conflict Detection & Notify</option>
                  <option value="AI_REVIEW_MANUAL_MERGE">3. AI Review & Manual Merge</option>
                  <option value="AUTOMATIC_MERGE">4. Automatic Merge</option>
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Required Human Approvals</label>
                <Input
                  type="number"
                  min={0}
                  max={10}
                  value={approvals}
                  onChange={(e) => setApprovals(Number(e.target.value))}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Allowed Destination Branches</label>
                <Input
                  value={branches}
                  onChange={(e) => setBranches(e.target.value)}
                  placeholder="main, production"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Required CI Checks</label>
                <Input
                  value={checks}
                  onChange={(e) => setChecks(e.target.value)}
                  placeholder="build, test"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Block Merge Security Severity</label>
                <Select className="w-full" value={securitySeverity} onChange={(e) => setSecuritySeverity(e.target.value)}>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Preferred Merge Method</label>
                <Select className="w-full" value={mergeMethod} onChange={(e) => setMergeMethod(e.target.value)}>
                  <option value="squash">Squash Merge</option>
                  <option value="merge">Merge Commit</option>
                  <option value="rebase">Rebase Merge</option>
                  <option value="native_auto_merge">GitHub Native Auto-Merge</option>
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Max PR Changed Files</label>
                <Input type="number" min={1} max={2000} value={maxFiles} onChange={(e) => setMaxFiles(Number(e.target.value))} />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Max PR Changed Lines</label>
                <Input type="number" min={10} max={50000} value={maxLines} onChange={(e) => setMaxLines(Number(e.target.value))} />
              </div>

              <div className="flex flex-wrap gap-6 text-xs md:col-span-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  Rule Enabled
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={requireAi} onChange={(e) => setRequireAi(e.target.checked)} />
                  Require Gemini AI Review completion
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={autoMergeApproved} onChange={(e) => setAutoMergeApproved(e.target.checked)} />
                  Explicit Admin Approval for Automatic Merge
                </label>
              </div>

              <div className="flex gap-2 md:col-span-2">
                <Button type="submit" variant="accent" size="sm" disabled={saving}>
                  {saving ? "Saving..." : editingId ? "Update Rule" : "Create Rule"}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={closeForm}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Skeleton className="h-56" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<Sliders className="h-8 w-8" />}
          title="No custom automation rules configured"
          description="Create a global, organization, or repository policy rule to govern required checks, approvals, and auto-merge eligibility."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {rules.map((r) => {
            const targetLabel =
              r.scope === "REPOSITORY" && typeof r.repositoryId === "object" && r.repositoryId
                ? r.repositoryId.fullName || r.repositoryId.name
                : r.scope === "ORGANIZATION" && typeof r.organizationId === "object" && r.organizationId
                  ? r.organizationId.name
                  : "All Repositories";

            return (
              <Card key={r._id} className={!r.enabled ? "opacity-70" : ""}>
                <CardHeader className="flex flex-row items-start justify-between gap-2">
                  <div>
                    <CardTitle>{r.name}</CardTitle>
                    <CardDescription>
                      {r.scope} ({targetLabel}) • Version v{r.version}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={r.enabled ? "ACTIVE" : "SUSPENDED"} />
                    <StatusBadge status={r.automationMode} />
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  <div>
                    Allowed Branches: <code className="font-mono">{r.allowedDestinationBranches.join(", ")}</code>
                  </div>
                  <div>
                    Required Checks: <code className="font-mono">{r.requiredChecks.join(", ") || "None specified"}</code>
                  </div>
                  <div>
                    Required Approvals: <strong>{r.requiredApprovals}</strong> • Security Threshold: <strong>{r.blockOnSecuritySeverity}</strong> • Merge: <strong>{r.allowedMergeMethods?.join(", ")}</strong>
                  </div>
                  <div>
                    AI Review Required: <strong>{r.requireAiReview ? "Yes" : "No"}</strong> • Auto-Merge Approved: <strong>{r.autoMergeApprovedByAdmin ? "Yes" : "No"}</strong>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <Button variant="outline" size="sm" onClick={() => toggleRuleEnabled(r)}>
                      <Power className="h-3 w-3" /> {r.enabled ? "Disable" : "Enable"}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEditForm(r)}>
                      <Pencil className="h-3 w-3" /> Edit
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setDeleteTarget(r)}>
                      <Trash2 className="h-3 w-3 text-red-600" /> Delete
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmKillOpen}
        title={killSwitch ? "Deactivate Emergency Kill Switch?" : "Activate Global Emergency Kill Switch?"}
        description={
          killSwitch
            ? "Automation pipelines will resume evaluating repository policies normally."
            : "This immediately halts all automatic merges across every connected organization and repository."
        }
        confirmLabel={killSwitch ? "Deactivate Kill Switch" : "Activate Emergency Stop"}
        destructive={!killSwitch}
        onCancel={() => setConfirmKillOpen(false)}
        onConfirm={toggleKillSwitch}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Automation Rule?"
        description={`Permanently delete automation rule "${deleteTarget?.name || ""}"? Affected repositories will fall back to organization/global defaults.`}
        confirmLabel="Delete Rule"
        destructive
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteRule}
      />
    </div>
  );
}
