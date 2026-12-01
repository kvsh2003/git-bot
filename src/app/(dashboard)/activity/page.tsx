"use client";

import * as React from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { formatDateTime } from "@/utils/format";

interface ActivityRow {
  _id: string;
  category: string;
  severity: string;
  title: string;
  description: string;
  createdAt: string;
  repositoryId?: { name: string; fullName: string };
}

export default function ActivityPage() {
  const [items, setItems] = React.useState<ActivityRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/activity?page=${page}&category=${category}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load activity");
      setItems(json.data.activities || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load activity");
    } finally {
      setLoading(false);
    }
  }, [page, category]);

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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Activity Feed</h1>
          <p className="text-xs text-slate-500">Chronological stream of automation pipeline events.</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={category} onChange={(e) => { setPage(1); setCategory(e.target.value); }}>
            <option value="ALL">All Categories</option>
            <option value="PULL_REQUEST">Pull Requests</option>
            <option value="CONFLICT">Conflicts</option>
            <option value="AI_REVIEW">AI Reviews</option>
            <option value="SECURITY">Security</option>
            <option value="MERGE">Merges</option>
            <option value="EMAIL">Emails</option>
            <option value="SYNC">Repository Sync</option>
          </Select>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState icon={<Activity className="h-8 w-8" />} title="No activity events" description="Events will stream here as GitHub webhooks and background jobs execute." />
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((a) => (
              <div key={a._id} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={a.severity} />
                    <span className="font-mono text-[10px] text-slate-400">{a.category}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{a.title}</span>
                  </div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400">{a.description}</p>
                </div>
                <span className="shrink-0 text-[11px] text-slate-400">{formatDateTime(a.createdAt)}</span>
              </div>
            ))}
          </div>
          <Pagination page={page} totalPages={meta.totalPages} total={meta.total} onPageChange={setPage} />
        </Card>
      )}
    </div>
  );
}
