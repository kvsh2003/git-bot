"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ErrorState, Skeleton } from "@/components/shared/states";
import {
  DailyPrActivityChart,
  SimpleBarChart,
  WeeklyMergeRateChart,
} from "@/components/charts/analytics-charts";

export default function AnalyticsPage() {
  const [days, setDays] = React.useState("30");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [series, setSeries] = React.useState<{
    dailyPrActivity: Array<{ date: string; opened: number; merged: number; conflicted: number }>;
    weeklyMerges: Array<{ week: string; total: number; succeeded: number; successRate: number }>;
    monthlyConflicts: Array<{ month: string; conflicts: number }>;
    processingTimeSeries: Array<{ date: string; avgMs: number }>;
    repoActivity: Array<{ name: string; prs: number; merged: number }>;
    aiTokenUsage: Array<{ date: string; tokens: number; costUsd: number }>;
    developerActivity: Array<{ developer: string; prs: number; merged: number }>;
  } | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/analytics?days=${days}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load analytics");
      setSeries(json.data.series);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, [days]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Analytics</h1>
          <p className="text-xs text-slate-500">
            Organization-wide and repository-level automation telemetry aggregated directly from MongoDB.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="7">Last 7 Days</option>
            <option value="30">Last 30 Days</option>
            <option value="90">Last 90 Days</option>
            <option value="180">Last 180 Days</option>
          </Select>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-72" />
          ))}
        </div>
      ) : error || !series ? (
        <ErrorState message={error || "No analytics data"} onRetry={load} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Daily Pull Request Activity</CardTitle>
              <CardDescription>Opened, merged, and conflicted Pull Requests</CardDescription>
            </CardHeader>
            <CardContent>
              <DailyPrActivityChart data={series.dailyPrActivity} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Weekly Merge Success Rate (%)</CardTitle>
              <CardDescription>Successful merge ratio across automated and manual merges</CardDescription>
            </CardHeader>
            <CardContent>
              <WeeklyMergeRateChart data={series.weeklyMerges} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Monthly Conflict Frequency</CardTitle>
              <CardDescription>Merge conflicts detected per month</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBarChart
                data={series.monthlyConflicts}
                xKey="month"
                yKey="conflicts"
                label="Conflicts"
                color="#ef4444"
                emptyMessage="No conflicts detected in this timeframe."
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>PR Processing Time (ms)</CardTitle>
              <CardDescription>Average end-to-end PR metadata sync & analysis duration</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBarChart
                data={series.processingTimeSeries}
                xKey="date"
                yKey="avgMs"
                label="Avg ms"
                color="#8b5cf6"
                emptyMessage="No processing timings recorded yet."
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Repository Activity</CardTitle>
              <CardDescription>Pull Requests per repository</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBarChart
                data={series.repoActivity}
                xKey="name"
                yKey="prs"
                label="PRs"
                color="#0ea5e9"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>AI Token Usage</CardTitle>
              <CardDescription>Daily Gemini API token consumption</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBarChart
                data={series.aiTokenUsage}
                xKey="date"
                yKey="tokens"
                label="Tokens"
                color="#f97316"
              />
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Developer Contribution Activity</CardTitle>
              <CardDescription>Top contributors by Pull Request volume</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBarChart
                data={series.developerActivity}
                xKey="developer"
                yKey="prs"
                label="PRs"
                color="#10b981"
              />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
