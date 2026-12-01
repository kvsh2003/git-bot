"use client";

import * as React from "react";
import { Pencil, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";

interface NotificationPrefs {
  emailEnabled: boolean;
  onConflict: boolean;
  onCiFailure: boolean;
  onSecurityFinding: boolean;
  onChangesRequested: boolean;
  onMergeEligible: boolean;
  onAutoMerge: boolean;
}

interface DeveloperRow {
  _id: string;
  name: string;
  githubUsername: string;
  verifiedEmail?: string;
  emailVerified: boolean;
  emailSource: string;
  organizationId?: { _id: string; name: string };
  notificationPreferences?: NotificationPrefs;
}

const DEFAULT_PREFS: NotificationPrefs = {
  emailEnabled: true,
  onConflict: true,
  onCiFailure: true,
  onSecurityFinding: true,
  onChangesRequested: true,
  onMergeEligible: true,
  onAutoMerge: true,
};

export default function DevelopersPage() {
  const { toast } = useToast();
  const [developers, setDevelopers] = React.useState<DeveloperRow[]>([]);
  const [orgs, setOrgs] = React.useState<Array<{ _id: string; name: string }>>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [showForm, setShowForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DeveloperRow | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [name, setName] = React.useState("");
  const [githubUsername, setGithubUsername] = React.useState("");
  const [verifiedEmail, setVerifiedEmail] = React.useState("");
  const [emailVerified, setEmailVerified] = React.useState(true);
  const [organizationId, setOrganizationId] = React.useState("");
  const [prefs, setPrefs] = React.useState<NotificationPrefs>(DEFAULT_PREFS);

  const load = React.useCallback(async () => {
    try {
      const [devRes, orgRes] = await Promise.all([
        fetch("/api/developers"),
        fetch("/api/organizations"),
      ]);
      const devJson = await devRes.json();
      const orgJson = await orgRes.json();
      if (!devRes.ok) throw new Error(devJson?.error?.message || "Failed to load developers");
      setDevelopers(devJson.data.developers || []);
      const orgList = orgJson.data?.organizations || [];
      setOrgs(orgList);
      if (orgList[0]?._id && !organizationId) setOrganizationId(orgList[0]._id);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load developers");
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  function openAddForm() {
    setEditingId(null);
    setName("");
    setGithubUsername("");
    setVerifiedEmail("");
    setEmailVerified(true);
    setOrganizationId(orgs[0]?._id || "");
    setPrefs(DEFAULT_PREFS);
    setShowForm(true);
  }

  function openEditForm(dev: DeveloperRow) {
    setEditingId(dev._id);
    setName(dev.name);
    setGithubUsername(dev.githubUsername);
    setVerifiedEmail(dev.verifiedEmail || "");
    setEmailVerified(Boolean(dev.emailVerified));
    setOrganizationId(dev.organizationId?._id || orgs[0]?._id || "");
    setPrefs({ ...DEFAULT_PREFS, ...(dev.notificationPreferences || {}) });
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const method = editingId ? "PATCH" : "POST";
      const payload = editingId
        ? {
            id: editingId,
            name,
            githubUsername,
            verifiedEmail,
            emailVerified,
            organizationId,
            notificationPreferences: prefs,
          }
        : {
            name,
            githubUsername,
            verifiedEmail,
            emailVerified,
            organizationId,
            notificationPreferences: prefs,
          };

      const res = await fetch("/api/developers", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.ok) {
        toast({
          title: editingId ? "Developer updated" : "Developer profile added",
          variant: "success",
        });
        closeForm();
        await load();
      } else {
        toast({ title: "Save failed", description: json?.error?.message, variant: "error" });
      }
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/developers?id=${encodeURIComponent(deleteTarget._id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (res.ok) {
        toast({
          title: "Developer deleted",
          description: `@${deleteTarget.githubUsername} removed.`,
          variant: "success",
        });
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Developers</h1>
          <p className="text-xs text-slate-500">
            Manage verified developer GitHub identities, notification emails, and per-event email alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          <Button variant="accent" size="sm" onClick={openAddForm}>
            <Plus className="h-3.5 w-3.5" /> Add / Map Developer
          </Button>
        </div>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingId ? "Edit Developer Profile" : "Add / Map Developer Profile"}
            </CardTitle>
            <CardDescription>
              Only verified email addresses receive conflict, AI review, CI, and security notifications.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">Full Name</label>
                <Input required placeholder="Full Name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">GitHub Username</label>
                <Input
                  required
                  placeholder="GitHub Username (without @)"
                  value={githubUsername}
                  onChange={(e) => setGithubUsername(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Notification Email</label>
                <Input
                  type="email"
                  placeholder="Verified Email Address"
                  value={verifiedEmail}
                  onChange={(e) => setVerifiedEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Organization</label>
                <Select className="w-full" value={organizationId} onChange={(e) => setOrganizationId(e.target.value)} required>
                  <option value="">Select Organization</option>
                  {orgs.map((o) => (
                    <option key={o._id} value={o._id}>{o.name}</option>
                  ))}
                </Select>
              </div>

              <label className="flex items-center gap-2 text-xs md:col-span-2">
                <input type="checkbox" checked={emailVerified} onChange={(e) => setEmailVerified(e.target.checked)} />
                Confirm this email address is verified and authorized for notifications
              </label>

              <div className="rounded-md border border-slate-200 p-3 text-xs md:col-span-2 dark:border-slate-800">
                <div className="mb-2 font-semibold">Email Alert Preferences</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.emailEnabled}
                      onChange={(e) => setPrefs((p) => ({ ...p, emailEnabled: e.target.checked }))}
                    />
                    All Emails Enabled
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onConflict}
                      onChange={(e) => setPrefs((p) => ({ ...p, onConflict: e.target.checked }))}
                    />
                    Merge Conflicts
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onChangesRequested}
                      onChange={(e) => setPrefs((p) => ({ ...p, onChangesRequested: e.target.checked }))}
                    />
                    AI Reviews / Changes
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onCiFailure}
                      onChange={(e) => setPrefs((p) => ({ ...p, onCiFailure: e.target.checked }))}
                    />
                    CI Failures
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onSecurityFinding}
                      onChange={(e) => setPrefs((p) => ({ ...p, onSecurityFinding: e.target.checked }))}
                    />
                    Security Findings
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onMergeEligible}
                      onChange={(e) => setPrefs((p) => ({ ...p, onMergeEligible: e.target.checked }))}
                    />
                    Merge Eligible
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prefs.onAutoMerge}
                      onChange={(e) => setPrefs((p) => ({ ...p, onAutoMerge: e.target.checked }))}
                    />
                    Auto-Merge Events
                  </label>
                </div>
              </div>

              <div className="flex gap-2 md:col-span-2">
                <Button type="submit" variant="accent" size="sm" disabled={saving}>
                  {saving ? "Saving..." : editingId ? "Update Developer" : "Save Developer"}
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
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : developers.length === 0 ? (
        <EmptyState
          icon={<Users className="h-8 w-8" />}
          title="No developer profiles yet"
          description="Developers are discovered from Pull Requests or can be added manually with verified notification emails."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Developer</th>
                  <th className="px-4 py-3">Organization</th>
                  <th className="px-4 py-3">Notification Email</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3">Email Alerts</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {developers.map((d) => (
                  <tr key={d._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{d.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">@{d.githubUsername}</div>
                    </td>
                    <td className="px-4 py-3">{d.organizationId?.name || "—"}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {d.verifiedEmail || "Not configured"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={d.emailVerified ? "VERIFIED" : "UNAVAILABLE"} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={d.notificationPreferences?.emailEnabled ? "ACTIVE" : "SUSPENDED"} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => openEditForm(d)}>
                          <Pencil className="h-3 w-3" /> Edit
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setDeleteTarget(d)}>
                          <Trash2 className="h-3 w-3 text-red-600" /> Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Developer Profile?"
        description={`Remove @${deleteTarget?.githubUsername || ""} (${deleteTarget?.name || ""}) from verified developer mappings? Future conflict/AI alerts will not email this profile unless re-added.`}
        confirmLabel="Delete Developer"
        destructive
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
