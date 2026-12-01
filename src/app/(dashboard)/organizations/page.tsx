"use client";

import * as React from "react";
import Link from "next/link";
import {
  Building2,
  ExternalLink,
  GitBranch,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";
import { formatDateTime } from "@/utils/format";

interface OrgItem {
  _id: string;
  name: string;
  githubLogin: string;
  accountType: string;
  status: string;
  aiDataProcessingApproved: boolean;
  lastSyncedAt?: string;
  repositoryStats: { total: number; authorized: number };
  installations: Array<{
    installationId: number;
    repositorySelection: string;
    status: string;
  }>;
}

export default function OrganizationsPage() {
  const { toast } = useToast();
  const [orgs, setOrgs] = React.useState<OrgItem[]>([]);
  const [installUrl, setInstallUrl] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [disconnectTarget, setDisconnectTarget] = React.useState<OrgItem | null>(null);
  const [disconnecting, setDisconnecting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const [orgRes, intRes] = await Promise.all([
        fetch("/api/organizations"),
        fetch("/api/integrations"),
      ]);
      const json = await orgRes.json();
      const intJson = await intRes.json().catch(() => ({}));
      if (!orgRes.ok) throw new Error(json?.error?.message || "Failed to load organizations");
      setOrgs(json.data.organizations || []);
      setInstallUrl(intJson?.data?.githubApp?.installationUrl || null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load organizations");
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

  async function handleSyncAll() {
    setSyncing(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_all" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Sync failed");
      toast({
        title: "Synchronization completed",
        description: `Synced ${json.data.installationsSynced} installation(s) and ${json.data.repositoriesSynced} repository(ies).`,
        variant: "success",
      });
      await load();
    } catch (e) {
      toast({
        title: "Sync failed",
        description: e instanceof Error ? e.message : "Unable to sync GitHub installations",
        variant: "error",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function toggleAiApproval(org: OrgItem) {
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve_ai_policy",
          organizationId: org._id,
          approved: !org.aiDataProcessingApproved,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Update failed");
      toast({
        title: "AI data policy updated",
        description: `${org.name}: private repo AI processing ${!org.aiDataProcessingApproved ? "approved" : "revoked"}.`,
        variant: "success",
      });
      await load();
    } catch (e) {
      toast({
        title: "Update failed",
        description: e instanceof Error ? e.message : "Error updating organization",
        variant: "error",
      });
    }
  }

  async function confirmDisconnect() {
    if (!disconnectTarget) return;
    setDisconnecting(true);
    try {
      const res = await fetch(
        `/api/organizations?id=${encodeURIComponent(disconnectTarget._id)}&uninstallOnGitHub=true`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to disconnect GitHub account");
      toast({
        title: "GitHub account disconnected",
        description: `@${disconnectTarget.githubLogin} was removed and uninstalled. You can now connect a new GitHub account.`,
        variant: "success",
      });
      setDisconnectTarget(null);
      await load();
    } catch (e) {
      toast({
        title: "Disconnect failed",
        description: e instanceof Error ? e.message : "Error disconnecting organization",
        variant: "error",
      });
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Organizations & Accounts</h1>
          <p className="text-xs text-slate-500">
            Connect, synchronize, or disconnect GitHub organizations and personal accounts authorized via the GitHub App.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {installUrl ? (
            <a href={installUrl} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm">
                <GitBranch className="h-3.5 w-3.5" />
                Connect GitHub Account / Org
                <ExternalLink className="h-3 w-3" />
              </Button>
            </a>
          ) : (
            <Link href="/integrations">
              <Button variant="outline" size="sm">
                <GitBranch className="h-3.5 w-3.5" />
                Configure GitHub App
              </Button>
            </Link>
          )}
          <Button variant="accent" size="sm" onClick={handleSyncAll} disabled={syncing}>
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Synchronizing..." : "Sync All Installations"}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : orgs.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-8 w-8" />}
          title="No GitHub organizations connected"
          description="Install the Kaishi AI DevOps GitHub App on any GitHub account or organization, then click Sync All Installations."
          action={
            installUrl ? (
              <a href={installUrl} target="_blank" rel="noreferrer">
                <Button variant="accent" size="sm">
                  <GitBranch className="h-3.5 w-3.5" />
                  Connect New GitHub Account
                  <ExternalLink className="h-3 w-3" />
                </Button>
              </a>
            ) : (
              <Link href="/integrations">
                <Button variant="accent" size="sm">
                  Configure GitHub App
                </Button>
              </Link>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {orgs.map((org) => (
            <Card key={org._id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle>{org.name}</CardTitle>
                  <CardDescription>
                    @{org.githubLogin} • {org.accountType}
                  </CardDescription>
                </div>
                <StatusBadge status={org.status} />
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-md bg-slate-50 p-3 dark:bg-slate-950">
                  <div>
                    <div className="text-slate-500">Authorized Repos</div>
                    <div className="mt-0.5 text-sm font-semibold">
                      {org.repositoryStats.authorized} / {org.repositoryStats.total}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Last Synced</div>
                    <div className="mt-0.5 font-medium">{formatDateTime(org.lastSyncedAt)}</div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {org.installations.map((inst) => (
                    <div
                      key={inst.installationId}
                      className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5 dark:border-slate-800"
                    >
                      <span className="font-mono text-[11px]">
                        Installation #{inst.installationId} ({inst.repositorySelection} repos)
                      </span>
                      <StatusBadge status={inst.status} />
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Private Repo AI Policy:{" "}
                    <strong>{org.aiDataProcessingApproved ? "Approved" : "Not Approved"}</strong>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => toggleAiApproval(org)}>
                      {org.aiDataProcessingApproved ? "Revoke AI" : "Approve AI"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDisconnectTarget(org)}
                    >
                      <Unplug className="h-3 w-3 text-red-600" />
                      Remove
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        title={`Disconnect @${disconnectTarget?.githubLogin || ""}?`}
        description="This will uninstall the GitHub App installation for this account and remove its synced repositories, PRs, conflicts, and reviews from Kaishi AI DevOps (global Automation Rules are preserved). You can then connect a different GitHub account."
        confirmLabel="Remove & Disconnect Account"
        destructive
        loading={disconnecting}
        onCancel={() => setDisconnectTarget(null)}
        onConfirm={confirmDisconnect}
      />
    </div>
  );
}
