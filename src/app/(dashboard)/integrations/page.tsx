"use client";

import * as React from "react";
import {
  Activity,
  CheckCircle2,
  Database,
  ExternalLink,
  GitBranch,
  KeyRound,
  Mail,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, Skeleton } from "@/components/shared/states";
import { useToast } from "@/components/shared/toast";
import { formatDateTime } from "@/utils/format";

interface VerifiedService {
  key: string;
  name: string;
  status: "CONNECTED" | "FAILED" | "NOT CONFIGURED" | "NOT TESTED";
  summary: string;
  troubleshooting?: string;
}

interface FullReport {
  timestamp: string;
  autoMergeEnabled: boolean;
  killSwitchActive: boolean;
  services: VerifiedService[];
}

export default function IntegrationsPage() {
  const { toast } = useToast();
  const [data, setData] = React.useState<Record<string, Record<string, unknown>> | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [testing, setTesting] = React.useState<string | null>(null);
  const [syncingRepos, setSyncingRepos] = React.useState(false);
  const [verifyingAll, setVerifyingAll] = React.useState(false);
  const [testRecipient, setTestRecipient] = React.useState("");
  const [fullReport, setFullReport] = React.useState<FullReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Post-login GitHub App configuration form state
  const [showGhConfigForm, setShowGhConfigForm] = React.useState(false);
  const [ghAppId, setGhAppId] = React.useState("");
  const [ghAppSlug, setGhAppSlug] = React.useState("");
  const [ghPrivateKey, setGhPrivateKey] = React.useState("");
  const [ghWebhookSecret, setGhWebhookSecret] = React.useState("");
  const [savingGhConfig, setSavingGhConfig] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/integrations");
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load integrations");
      setData(json.data);
      const gh = json.data?.githubApp;
      if (gh) {
        setGhAppId((prev) => prev || String(gh.appId || ""));
        setGhAppSlug((prev) => prev || String(gh.appSlug || ""));
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load integrations");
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

  async function handlePemFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setGhPrivateKey(text.trim());
    toast({ title: `Loaded PEM file: ${file.name}`, variant: "success" });
  }

  async function saveGitHubConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingGhConfig(true);
    try {
      const res = await fetch("/api/integrations/github/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: ghAppId,
          appSlug: ghAppSlug,
          privateKey: ghPrivateKey,
          webhookSecret: ghWebhookSecret,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save GitHub configuration");

      setGhPrivateKey("");
      setGhWebhookSecret("");
      setShowGhConfigForm(false);

      if (json.data?.verified) {
        toast({
          title: "GitHub App configured & verified",
          description: `Connected as ${json.data.appName} (${json.data.installationsCount ?? 0} installation(s)).`,
          variant: "success",
        });
      } else {
        toast({
          title: "GitHub config saved, verification failed",
          description: json.data?.error || "Verify App ID and PEM private key.",
          variant: "error",
        });
      }
      await load();
    } catch (err) {
      toast({
        title: "Configuration failed",
        description: err instanceof Error ? err.message : "Unable to save GitHub configuration",
        variant: "error",
      });
    } finally {
      setSavingGhConfig(false);
    }
  }

  async function clearGitHubDashboardConfig() {
    const res = await fetch("/api/integrations/github/config", { method: "DELETE" });
    const json = await res.json();
    if (res.ok) {
      setGhAppId("");
      setGhAppSlug("");
      setGhPrivateKey("");
      setGhWebhookSecret("");
      toast({
        title: "Dashboard GitHub App config cleared",
        description: "You can now configure a new GitHub App or fall back to .env.",
        variant: "success",
      });
      await load();
    } else {
      toast({ title: "Reset failed", description: json?.error?.message, variant: "error" });
    }
  }

  async function syncGitHubInstallations() {
    setSyncingRepos(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_all" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Sync failed");
      toast({
        title: "GitHub repositories synchronized",
        description: `Synced ${json.data.installationsSynced} installation(s) and ${json.data.repositoriesSynced} repository(ies).`,
        variant: "success",
      });
    } catch (err) {
      toast({
        title: "Sync failed",
        description: err instanceof Error ? err.message : "Unable to synchronize repositories",
        variant: "error",
      });
    } finally {
      setSyncingRepos(false);
    }
  }

  async function runConnectionTest(provider: "github" | "gemini" | "smtp") {
    setTesting(provider);
    try {
      const res = await fetch(`/api/integrations/${provider}/test`, { method: "POST" });
      const json = await res.json();
      if (res.ok && json.data?.ok) {
        toast({
          title: `${provider.toUpperCase()} connection healthy`,
          description: "Live verification succeeded.",
          variant: "success",
        });
      } else {
        toast({
          title: `${provider.toUpperCase()} verification failed`,
          description: json.data?.error || json?.error?.message || "Check credentials",
          variant: "error",
        });
      }
      await load();
    } finally {
      setTesting(null);
    }
  }

  async function runFullVerification() {
    setVerifyingAll(true);
    try {
      const res = await fetch("/api/integrations/verify-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          testRecipient.trim() ? { testEmailRecipient: testRecipient.trim() } : {}
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Verification failed");
      }
      setFullReport(json.data as FullReport);
      const failedCount = (json.data as FullReport).services.filter(
        (s) => s.status === "FAILED"
      ).length;
      toast({
        title:
          failedCount === 0
            ? "Full integration health check completed"
            : `Health check found ${failedCount} failing service(s)`,
        variant: failedCount === 0 ? "success" : "error",
      });
      await load();
    } catch (e) {
      toast({
        title: "Full verification error",
        description: e instanceof Error ? e.message : "Unable to complete verification",
        variant: "error",
      });
    } finally {
      setVerifyingAll(false);
    }
  }

  if (loading) return <Skeleton className="h-96" />;
  if (error || !data) return <ErrorState message={error || "Unavailable"} onRetry={load} />;

  const gh = data.githubApp;
  const gem = data.gemini;
  const smtp = data.smtp;
  const mongo = data.mongodb;
  const perms =
    (gh.requiredPermissions as Array<{
      name: string;
      access: string;
      justification: string;
    }>) || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            GitHub & Platform Integrations
          </h1>
          <p className="text-xs text-slate-500">
            Configure your GitHub App after admin login (encrypted with AES-256-GCM) and verify live connectivity across all services.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="email"
            placeholder="Optional test email recipient"
            value={testRecipient}
            onChange={(e) => setTestRecipient(e.target.value)}
            className="h-8 w-56 text-xs"
          />
          <Button
            variant="accent"
            size="sm"
            disabled={verifyingAll}
            onClick={runFullVerification}
          >
            <Activity className={`h-3.5 w-3.5 ${verifyingAll ? "animate-spin" : ""}`} />
            {verifyingAll ? "Verifying All..." : "Run Full Health Check"}
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* Live Full Verification Matrix */}
      {fullReport && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-orange-500" />
                Live Integration Verification Report
              </CardTitle>
              <CardDescription>
                Executed {formatDateTime(fullReport.timestamp)} • Auto-Merge:{" "}
                <strong>{fullReport.autoMergeEnabled ? "ENABLED" : "DISABLED"}</strong> • Kill
                Switch: <strong>{fullReport.killSwitchActive ? "ACTIVE" : "OFF"}</strong>
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {fullReport.services.map((svc) => (
              <div
                key={svc.key}
                className="rounded-md border border-slate-200 p-3 text-xs dark:border-slate-800"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {svc.name}
                  </span>
                  <StatusBadge
                    status={
                      svc.status === "CONNECTED"
                        ? "HEALTHY"
                        : svc.status === "FAILED"
                          ? "FAILED"
                          : svc.status === "NOT CONFIGURED"
                            ? "UNAVAILABLE"
                            : "PENDING"
                    }
                  />
                </div>
                <div className="mt-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">
                  {svc.status}
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-300">{svc.summary}</p>
                {svc.troubleshooting && (
                  <p className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    {svc.troubleshooting}
                  </p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* GitHub App Configuration & Wizard Card */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <GitBranch className="h-5 w-5" />
            <div>
              <CardTitle>GitHub App Integration</CardTitle>
              <CardDescription>
                Configure your GitHub App credentials here after admin sign-in. Secrets are encrypted at rest with AES-256-GCM and never displayed.
              </CardDescription>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={String(gh.healthStatus)} />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowGhConfigForm((s) => !s)}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showGhConfigForm ? "Hide Config Form" : "Configure GitHub App"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={syncingRepos}
              onClick={syncGitHubInstallations}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingRepos ? "animate-spin" : ""}`} />
              {syncingRepos ? "Syncing..." : "Sync Repos"}
            </Button>
            <Button
              variant="accent"
              size="sm"
              disabled={testing === "github"}
              onClick={() => runConnectionTest("github")}
            >
              {testing === "github" ? "Testing..." : "Verify Connection"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {showGhConfigForm && (
            <form
              onSubmit={saveGitHubConfig}
              className="space-y-3 rounded-lg border border-orange-200 bg-orange-50/40 p-4 dark:border-orange-900/50 dark:bg-orange-950/20"
            >
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Configure GitHub App Credentials (Super Admin)
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium">GitHub App ID</label>
                  <Input
                    required
                    value={ghAppId}
                    onChange={(e) => setGhAppId(e.target.value)}
                    placeholder="e.g. 6014037"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">GitHub App Slug</label>
                  <Input
                    required
                    value={ghAppSlug}
                    onChange={(e) => setGhAppSlug(e.target.value)}
                    placeholder="e.g. kaishi-ai-devops"
                  />
                </div>
                <div className="md:col-span-2">
                  <div className="mb-1 flex items-center justify-between">
                    <label className="font-medium">
                      GitHub App Private Key (.pem){" "}
                      <span className="font-normal text-slate-500">
                        (leave blank to keep existing configured key)
                      </span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900">
                      <Upload className="h-3 w-3" /> Upload .pem File
                      <input
                        type="file"
                        accept=".pem,.key"
                        className="hidden"
                        onChange={handlePemFileUpload}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={4}
                    value={ghPrivateKey}
                    onChange={(e) => setGhPrivateKey(e.target.value)}
                    placeholder="-----BEGIN RSA PRIVATE KEY-----&#10;...&#10;-----END RSA PRIVATE KEY-----"
                    className="w-full rounded-md border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block font-medium">
                    GitHub Webhook Secret{" "}
                    <span className="font-normal text-slate-500">
                      (leave blank to keep existing configured secret)
                    </span>
                  </label>
                  <Input
                    type="password"
                    value={ghWebhookSecret}
                    onChange={(e) => setGhWebhookSecret(e.target.value)}
                    placeholder="Minimum 16 characters (HMAC-SHA256)"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="accent" size="sm" disabled={savingGhConfig}>
                  <Save className="h-3.5 w-3.5" />
                  {savingGhConfig ? "Encrypting & Verifying..." : "Save & Verify GitHub App"}
                </Button>
                {gh.configSource === "dashboard" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={clearGitHubDashboardConfig}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    Reset Saved Config
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowGhConfigForm(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">1. GitHub App ID</div>
              <div className="mt-1 font-mono font-semibold">
                {String(gh.appId || "Not configured")}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">
                Source: {String(gh.configSource || "env")}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">2. GitHub App Slug</div>
              <div className="mt-1 font-mono font-semibold">
                {String(gh.appSlug || "Not configured")}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">3. Webhook Endpoint</div>
              <div className="mt-1 truncate font-mono text-[11px]">
                {String(gh.webhookEndpoint)}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">4. Private Key Status</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium">
                {gh.privateKeyConfigured ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Configured (Hidden)
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5 text-red-500" /> Missing
                  </>
                )}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">5. Webhook Secret Status</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium">
                {gh.webhookSecretConfigured ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Configured
                    (HMAC-SHA256)
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5 text-red-500" /> Missing
                  </>
                )}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-slate-500">6. Install on GitHub Account / Org</div>
              <div className="mt-1">
                {gh.installationUrl ? (
                  <a
                    href={String(gh.installationUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-orange-600 hover:underline"
                  >
                    Install GitHub App <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-slate-400">Configure App Slug above</span>
                )}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 font-semibold">Least-Privilege Required GitHub App Permissions</div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {perms.map((p) => (
                <div
                  key={p.name}
                  className="rounded border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <div className="flex items-center justify-between font-medium">
                    <span>{p.name}</span>
                    <span className="font-mono text-[11px] text-orange-600">{p.access}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">{p.justification}</p>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Gemini, SMTP, MongoDB Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-orange-500" />
              <CardTitle>Google Gemini AI</CardTitle>
            </div>
            <StatusBadge status={String(gem.healthStatus)} />
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div>
              API Key: <code className="font-mono">{String(gem.apiKeyMasked)}</code>
            </div>
            <div>
              Primary Model: <code className="font-mono">{String(gem.primaryModel)}</code>
            </div>
            <div>
              Fallback Model: <code className="font-mono">{String(gem.fallbackModel)}</code>
            </div>
            <div>
              Daily Token Limit: <strong>{Number(gem.dailyTokenLimit).toLocaleString()}</strong>
            </div>
            <div>Last Checked: {formatDateTime(gem.lastCheckedAt as string | null)}</div>
            <Button
              variant="outline"
              size="sm"
              className="mt-2 w-full"
              disabled={testing === "gemini"}
              onClick={() => runConnectionTest("gemini")}
            >
              {testing === "gemini" ? "Testing Gemini..." : "Test Gemini API"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-sky-500" />
              <CardTitle>SMTP Email (Nodemailer)</CardTitle>
            </div>
            <StatusBadge status={String(smtp.healthStatus)} />
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div>
              Host: <code className="font-mono">{String(smtp.host || "Not configured")}</code>
            </div>
            <div>
              Port / TLS:{" "}
              <code className="font-mono">
                {String(smtp.port)} / {smtp.secure ? "TLS" : "STARTTLS"}
              </code>
            </div>
            <div>
              SMTP User: <code className="font-mono">{String(smtp.userMasked)}</code>
            </div>
            <div>
              From: <span className="truncate">{String(smtp.from)}</span>
            </div>
            <div>Last Checked: {formatDateTime(smtp.lastCheckedAt as string | null)}</div>
            <Button
              variant="outline"
              size="sm"
              className="mt-2 w-full"
              disabled={testing === "smtp"}
              onClick={() => runConnectionTest("smtp")}
            >
              {testing === "smtp" ? "Verifying SMTP..." : "Test SMTP Connection"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-500" />
              <CardTitle>MongoDB & Job Queue</CardTitle>
            </div>
            <StatusBadge status={String(mongo.healthStatus)} />
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div>
              Connection: <strong>{mongo.connected ? "Connected" : "Disconnected"}</strong>
            </div>
            <div>
              Ping Latency:{" "}
              <code className="font-mono">{mongo.latencyMs ? `${mongo.latencyMs}ms` : "—"}</code>
            </div>
            <div>Engine: Mongoose ODM + Durable MongoDB Job Queue</div>
            <div className="text-[11px] text-slate-500">
              Connection string credentials are kept strictly server-side.
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
