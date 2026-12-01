"use client";

import * as React from "react";
import { Pencil, Save, Trash2, UserPlus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";
import { SUPPORTED_TIMEZONES, USER_ROLES } from "@/constants";

interface StaffUserRow {
  _id: string;
  name: string;
  email: string;
  githubUsername?: string;
  role: string;
  status: string;
}

export default function SettingsPage() {
  const { toast } = useToast();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [currentUser, setCurrentUser] = React.useState<{
    id?: string;
    email: string;
    role: string;
    name: string;
  } | null>(null);
  const [users, setUsers] = React.useState<StaffUserRow[]>([]);

  // Settings state
  const [globalAutomationEnabled, setGlobalAutomationEnabled] = React.useState(true);
  const [aiReviewGlobalEnabled, setAiReviewGlobalEnabled] = React.useState(false);
  const [autoMergeGlobalEnabled, setAutoMergeGlobalEnabled] = React.useState(false);
  const [emailGlobalEnabled, setEmailGlobalEnabled] = React.useState(false);
  const [defaultTimezone, setDefaultTimezone] = React.useState("Asia/Tokyo");
  const [webhookRetentionDays, setWebhookRetentionDays] = React.useState(30);
  const [aiDailyTokenLimit, setAiDailyTokenLimit] = React.useState(100000);

  // Invite / Edit staff state
  const [editingUserId, setEditingUserId] = React.useState<string | null>(null);
  const [inviteName, setInviteName] = React.useState("");
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteGithub, setInviteGithub] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState("DEVELOPER");
  const [inviteStatus, setInviteStatus] = React.useState("ACTIVE");
  const [invitePassword, setInvitePassword] = React.useState("");

  const [deleteUserTarget, setDeleteUserTarget] = React.useState<StaffUserRow | null>(null);
  const [deletingUser, setDeletingUser] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/settings");
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load settings");
      const s = json.data.settings;
      setCurrentUser(json.data.currentUser);
      setUsers(json.data.users || []);
      setGlobalAutomationEnabled(Boolean(s.globalAutomationEnabled));
      setAiReviewGlobalEnabled(Boolean(s.aiReviewGlobalEnabled));
      setAutoMergeGlobalEnabled(Boolean(s.autoMergeGlobalEnabled));
      setEmailGlobalEnabled(Boolean(s.emailNotificationsGlobalEnabled));
      setDefaultTimezone(s.defaultTimezone || "Asia/Tokyo");
      setWebhookRetentionDays(Number(s.webhookRetentionDays || 30));
      setAiDailyTokenLimit(Number(s.aiDailyTokenLimit || 100000));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings");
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

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          globalAutomationEnabled,
          aiReviewGlobalEnabled,
          autoMergeGlobalEnabled,
          emailNotificationsGlobalEnabled: emailGlobalEnabled,
          defaultTimezone,
          webhookRetentionDays: Number(webhookRetentionDays),
          aiDailyTokenLimit: Number(aiDailyTokenLimit),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to update settings");
      toast({ title: "Platform settings saved", variant: "success" });
    } catch (e) {
      toast({ title: "Save failed", description: e instanceof Error ? e.message : "Error", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  function startEditUser(u: StaffUserRow) {
    setEditingUserId(u._id);
    setInviteName(u.name);
    setInviteEmail(u.email);
    setInviteGithub(u.githubUsername || "");
    setInviteRole(u.role);
    setInviteStatus(u.status);
    setInvitePassword("");
  }

  function resetUserForm() {
    setEditingUserId(null);
    setInviteName("");
    setInviteEmail("");
    setInviteGithub("");
    setInviteRole("DEVELOPER");
    setInviteStatus("ACTIVE");
    setInvitePassword("");
  }

  async function submitUserForm(e: React.FormEvent) {
    e.preventDefault();
    if (editingUserId) {
      const res = await fetch("/api/settings/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingUserId,
          name: inviteName,
          role: inviteRole,
          status: inviteStatus,
          githubUsername: inviteGithub,
          password: invitePassword || undefined,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        toast({ title: "Staff user updated", description: inviteEmail, variant: "success" });
        resetUserForm();
        await load();
      } else {
        toast({ title: "Update failed", description: json?.error?.message, variant: "error" });
      }
      return;
    }

    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: inviteName,
        email: inviteEmail,
        githubUsername: inviteGithub || undefined,
        role: inviteRole,
        password: invitePassword || undefined,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      toast({ title: "Staff user invited", description: `${inviteEmail} (${inviteRole})`, variant: "success" });
      resetUserForm();
      await load();
    } else {
      toast({ title: "Invite failed", description: json?.error?.message, variant: "error" });
    }
  }

  async function confirmDeleteUser() {
    if (!deleteUserTarget) return;
    setDeletingUser(true);
    try {
      const res = await fetch(`/api/settings/users?id=${encodeURIComponent(deleteUserTarget._id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (res.ok) {
        toast({ title: "Staff user deleted", description: deleteUserTarget.email, variant: "success" });
        setDeleteUserTarget(null);
        await load();
      } else {
        toast({ title: "Delete failed", description: json?.error?.message, variant: "error" });
      }
    } finally {
      setDeletingUser(false);
    }
  }

  if (loading) return <Skeleton className="h-96" />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Platform Settings</h1>
        <p className="text-xs text-slate-500">
          Global automation flags, UTC storage display timezone (including Asia/Tokyo and Asia/Colombo), AI quotas, and invite-only staff access.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Global Automation & Retention Configuration</CardTitle>
          <CardDescription>Super Admin permissions are required to modify global settings.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveSettings} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Display Timezone (Timestamps stored in UTC)</label>
              <Select className="w-full" value={defaultTimezone} onChange={(e) => setDefaultTimezone(e.target.value)}>
                {SUPPORTED_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Daily Gemini Token Budget</label>
              <Input type="number" min={1000} value={aiDailyTokenLimit} onChange={(e) => setAiDailyTokenLimit(Number(e.target.value))} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Webhook Event Retention (Days)</label>
              <Input type="number" min={1} max={365} value={webhookRetentionDays} onChange={(e) => setWebhookRetentionDays(Number(e.target.value))} />
            </div>

            <div className="space-y-2 text-xs md:col-span-2">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={globalAutomationEnabled} onChange={(e) => setGlobalAutomationEnabled(e.target.checked)} />
                Enable Global Automation Pipelines
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={aiReviewGlobalEnabled} onChange={(e) => setAiReviewGlobalEnabled(e.target.checked)} />
                Enable Gemini AI Code Review Globally (subject to per-repo private data approval)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={autoMergeGlobalEnabled} onChange={(e) => setAutoMergeGlobalEnabled(e.target.checked)} />
                Allow Automatic Merge Globally (also requires AUTO_MERGE_ENABLED=true and explicit repo admin approval)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={emailGlobalEnabled} onChange={(e) => setEmailGlobalEnabled(e.target.checked)} />
                Enable SMTP Developer Email Notifications Globally
              </label>
            </div>

            <div className="md:col-span-2">
              <Button type="submit" variant="accent" size="sm" disabled={saving}>
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Global Settings"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {currentUser?.role === "SUPER_ADMIN" && (
        <Card>
          <CardHeader>
            <CardTitle>Invite-Only Staff & RBAC Management</CardTitle>
            <CardDescription>
              Invite, edit roles/status, or remove authorized staff accounts. GitHub OAuth sign-ins require an existing account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <form onSubmit={submitUserForm} className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 p-4 md:grid-cols-3 dark:border-slate-800">
              <div className="flex items-center justify-between md:col-span-3">
                <span className="text-xs font-semibold">
                  {editingUserId ? `Editing Staff User (${inviteEmail})` : "Invite New Staff User"}
                </span>
                {editingUserId && (
                  <Button type="button" variant="ghost" size="sm" onClick={resetUserForm}>
                    <X className="h-3.5 w-3.5" /> Cancel Edit
                  </Button>
                )}
              </div>
              <Input required placeholder="Full Name" value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
              <Input
                required
                type="email"
                disabled={Boolean(editingUserId)}
                placeholder="Work Email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <Input placeholder="GitHub Username (for OAuth)" value={inviteGithub} onChange={(e) => setInviteGithub(e.target.value)} />
              <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                {USER_ROLES.map((r) => (
                  <option key={r} value={r}>{r.replace(/_/g, " ")}</option>
                ))}
              </Select>
              {editingUserId ? (
                <Select value={inviteStatus} onChange={(e) => setInviteStatus(e.target.value)}>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INVITED">INVITED</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                </Select>
              ) : null}
              <Input
                type="password"
                minLength={12}
                placeholder={editingUserId ? "Reset Password (optional, 12+ chars)" : "Optional Password (min 12 chars)"}
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
              />
              <div className="md:col-span-3">
                <Button type="submit" variant="accent" size="sm">
                  <UserPlus className="h-3.5 w-3.5" />
                  {editingUserId ? "Update Staff User" : "Invite Staff User"}
                </Button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {users.map((u) => (
                <div key={u._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <div className="font-semibold">
                      {u.name} {u.githubUsername ? <span className="font-mono text-[11px] text-slate-500">(@{u.githubUsername})</span> : null}
                    </div>
                    <div className="text-slate-500">{u.email}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={u.role} />
                    <StatusBadge status={u.status} />
                    <Button variant="outline" size="sm" onClick={() => startEditUser(u)}>
                      <Pencil className="h-3 w-3" /> Edit
                    </Button>
                    {currentUser.email !== u.email && (
                      <Button variant="outline" size="sm" onClick={() => setDeleteUserTarget(u)}>
                        <Trash2 className="h-3 w-3 text-red-600" /> Delete
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        title="Delete Staff User?"
        description={`Permanently delete ${deleteUserTarget?.name || ""} (${deleteUserTarget?.email || ""})? They will immediately lose dashboard access.`}
        confirmLabel="Delete User"
        destructive
        loading={deletingUser}
        onCancel={() => setDeleteUserTarget(null)}
        onConfirm={confirmDeleteUser}
      />
    </div>
  );
}
