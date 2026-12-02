"use client";

import * as React from "react";
import {
  AlertTriangle,
  Cloud,
  Cpu,
  Database,
  Gauge,
  Mail,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/shared/toast";
import type { FreeTierUsageSnapshot, UsageSourceTag } from "@/modules/analytics/free-tier.service";

function SourcePill({ source }: { source: UsageSourceTag }) {
  if (source === "ACTUAL_PROVIDER") {
    return (
      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
        Actual Provider
      </span>
    );
  }
  if (source === "INTERNAL_ESTIMATE") {
    return (
      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
        Internal Estimate
      </span>
    );
  }
  return (
    <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
      Provider Dashboard
    </span>
  );
}

function MeterBar({ value, max, danger }: { value: number; max: number; danger?: boolean }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const barColor =
    danger || pct >= 95
      ? "bg-red-500"
      : pct >= 75
        ? "bg-amber-500"
        : "bg-emerald-500";
  return (
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
      <div className={`h-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function FreeTierUsagePanel() {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = React.useState<FreeTierUsageSnapshot | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState({
    freeTierMode: true,
    maxDailyWorkerRuns: 20,
    maxDailyGeminiRequests: 200,
    aiDailyTokenLimit: 100000,
    maxDailyEmails: 100,
    githubActionsMonthlyMinutesBudget: 1800,
    mongodbStorageSoftLimitMb: 450,
  });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/analytics/free-tier");
      if (!res.ok) return;
      const json = await res.json();
      const data = json.data as FreeTierUsageSnapshot;
      setSnapshot(data);
      setForm({ ...data.hardLimits });
    } catch {
      // Non-blocking widget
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

  async function saveLimits(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/analytics/free-tier", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (res.ok) {
        setSnapshot(json.data);
        setEditing(false);
        toast({ title: "Free-tier hard limits updated", variant: "success" });
      } else {
        toast({
          title: "Could not update limits",
          description: json?.error?.message,
          variant: "error",
        });
      }
    } finally {
      setSaving(false);
    }
  }

  if (!snapshot) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-orange-500" />
            <CardTitle>Free Tier Usage &amp; Hard-Limit Guardrails</CardTitle>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                snapshot.freeTierMode
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {snapshot.freeTierMode ? "HARD LIMITS ACTIVE" : "SOFT MONITORING"}
            </span>
          </div>
          <CardDescription className="mt-1">
            Zero-cost deployment telemetry clearly distinguishing actual provider metrics from internally estimated usage. Free allowances are finite and automatically throttle optional automation before paid overages occur.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {editing ? "Close Limits" : "Configure Limits"}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {snapshot.anyHardLimitReached && (
          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Hard free-tier limit reached for:{" "}
              <strong>{snapshot.throttledServices.join(", ")}</strong>. Optional automation is paused and pending jobs remain safely persisted in MongoDB.
            </span>
          </div>
        )}

        {editing && (
          <form
            onSubmit={saveLimits}
            className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950"
          >
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                Max Daily GitHub Actions Runs
              </label>
              <Input
                type="number"
                min={1}
                max={500}
                value={form.maxDailyWorkerRuns}
                onChange={(e) =>
                  setForm({ ...form, maxDailyWorkerRuns: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                Monthly Actions Budget (min)
              </label>
              <Input
                type="number"
                min={60}
                max={50000}
                value={form.githubActionsMonthlyMinutesBudget}
                onChange={(e) =>
                  setForm({
                    ...form,
                    githubActionsMonthlyMinutesBudget: Number(e.target.value),
                  })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                Max Daily Gemini Requests
              </label>
              <Input
                type="number"
                min={1}
                max={5000}
                value={form.maxDailyGeminiRequests}
                onChange={(e) =>
                  setForm({ ...form, maxDailyGeminiRequests: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                Daily Gemini Token Limit
              </label>
              <Input
                type="number"
                min={1000}
                max={10000000}
                value={form.aiDailyTokenLimit}
                onChange={(e) =>
                  setForm({ ...form, aiDailyTokenLimit: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                Max Daily Gmail SMTP Emails
              </label>
              <Input
                type="number"
                min={1}
                max={500}
                value={form.maxDailyEmails}
                onChange={(e) =>
                  setForm({ ...form, maxDailyEmails: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium">
                MongoDB Soft Limit (MB / 512)
              </label>
              <Input
                type="number"
                min={50}
                max={5120}
                value={form.mongodbStorageSoftLimitMb}
                onChange={(e) =>
                  setForm({
                    ...form,
                    mongodbStorageSoftLimitMb: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="flex items-center justify-between sm:col-span-3">
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={form.freeTierMode}
                  onChange={(e) => setForm({ ...form, freeTierMode: e.target.checked })}
                />
                Enforce Free-Tier Hard Limits (stop optional automation before paid overages)
              </label>
              <Button type="submit" size="sm" variant="accent" disabled={saving}>
                {saving ? "Saving..." : "Save Hard Limits"}
              </Button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
          {/* 1. GitHub Actions */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Cpu className="h-3.5 w-3.5 text-slate-500" />
                GitHub Actions Worker
              </div>
              <SourcePill source={snapshot.githubActions.source} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="text-slate-500">Daily Runs</span>
              <span className="font-mono font-semibold">
                {snapshot.githubActions.runsToday} / {snapshot.githubActions.maxDailyRuns}
              </span>
            </div>
            <MeterBar
              value={snapshot.githubActions.runsToday}
              max={snapshot.githubActions.maxDailyRuns}
              danger={snapshot.githubActions.dailyBudgetExhausted}
            />
            <div className="mt-2 flex items-baseline justify-between text-[11px] text-slate-500">
              <span>Est. Monthly Minutes</span>
              <span className="font-mono">
                {snapshot.githubActions.estimatedMinutesThisMonth} /{" "}
                {snapshot.githubActions.monthlyMinutesBudget} min (
                {snapshot.githubActions.estimatedRemainingMinutes}m left)
              </span>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">
              {snapshot.githubActions.actualProviderBilling.note}
            </p>
          </div>

          {/* 2. Gemini Free Tier */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5 text-orange-500" />
                Gemini Free Tier API
              </div>
              <SourcePill source={snapshot.gemini.source} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="text-slate-500">Today&apos;s Requests</span>
              <span className="font-mono font-semibold">
                {snapshot.gemini.requestsToday} / {snapshot.gemini.maxDailyRequests}
              </span>
            </div>
            <MeterBar
              value={snapshot.gemini.requestsToday}
              max={snapshot.gemini.maxDailyRequests}
              danger={snapshot.gemini.quotaReached}
            />
            <div className="mt-2 flex items-baseline justify-between text-[11px] text-slate-500">
              <span>Today&apos;s Tokens</span>
              <span className="font-mono">
                {snapshot.gemini.tokensToday.toLocaleString()} /{" "}
                {snapshot.gemini.dailyTokenLimit.toLocaleString()}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">
              Model: {snapshot.gemini.model} • Month: {snapshot.gemini.requestsThisMonth} reqs /{" "}
              {snapshot.gemini.tokensThisMonth.toLocaleString()} tokens
            </p>
          </div>

          {/* 3. MongoDB Atlas Free Tier */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Database className="h-3.5 w-3.5 text-emerald-600" />
                MongoDB Atlas Storage (M0)
              </div>
              <SourcePill source={snapshot.mongodb.source} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="text-slate-500">Data + Index Size</span>
              <span className="font-mono font-semibold">
                {snapshot.mongodb.totalLogicalSizeMb} MB / {snapshot.mongodb.freeTierHardCapMb} MB
              </span>
            </div>
            <MeterBar
              value={snapshot.mongodb.totalLogicalSizeMb}
              max={snapshot.mongodb.freeTierHardCapMb}
              danger={snapshot.mongodb.softLimitReached}
            />
            <div className="mt-2 flex items-baseline justify-between text-[11px] text-slate-500">
              <span>Soft Warning Cap</span>
              <span className="font-mono">{snapshot.mongodb.softLimitMb} MB</span>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">{snapshot.mongodb.note}</p>
          </div>

          {/* 4. Gmail SMTP Notifications */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Mail className="h-3.5 w-3.5 text-sky-500" />
                Gmail SMTP Email Quota
              </div>
              <SourcePill source={snapshot.email.source} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="text-slate-500">Sent Today</span>
              <span className="font-mono font-semibold">
                {snapshot.email.sentToday} / {snapshot.email.maxDailyEmails}
              </span>
            </div>
            <MeterBar
              value={snapshot.email.sentToday}
              max={snapshot.email.maxDailyEmails}
              danger={snapshot.email.limitReached}
            />
            <p className="mt-2 text-[10px] text-slate-400">
              This month: {snapshot.email.sentThisMonth} sent • {snapshot.email.failedThisMonth}{" "}
              failed (verified developer emails only)
            </p>
          </div>

          {/* 5. Vercel Hobby App Hosting */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Cloud className="h-3.5 w-3.5 text-slate-500" />
                Vercel Hobby Hosting
              </div>
              <SourcePill source={snapshot.vercel.source} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs">
              <span className="text-slate-500">Environment</span>
              <span className="font-mono font-semibold">
                {snapshot.vercel.vercelEnv}
                {snapshot.vercel.vercelRegion ? ` (${snapshot.vercel.vercelRegion})` : ""}
              </span>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
              {snapshot.vercel.note}
            </p>
          </div>

          {/* 6. Queue Backlog */}
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Gauge className="h-3.5 w-3.5 text-indigo-500" />
                MongoDB Job Queue
              </div>
              <SourcePill source={snapshot.jobs.source} />
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">Pending</div>
                <div className="font-mono text-sm font-semibold">{snapshot.jobs.pending}</div>
              </div>
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">Failed</div>
                <div className="font-mono text-sm font-semibold text-amber-600">
                  {snapshot.jobs.failed}
                </div>
              </div>
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">Dead Letter</div>
                <div className="font-mono text-sm font-semibold text-red-600">
                  {snapshot.jobs.deadLetter}
                </div>
              </div>
            </div>
            <p className="mt-2 text-[10px] text-slate-400">
              Completed: {snapshot.jobs.completed} • Avg duration:{" "}
              {snapshot.jobs.avgDurationMs > 0 ? `${snapshot.jobs.avgDurationMs}ms` : "—"}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

