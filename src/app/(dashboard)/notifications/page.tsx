"use client";

import * as React from "react";
import { Bell, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { formatDateTime } from "@/utils/format";

interface NotifRow {
  _id: string;
  recipientUsername: string;
  recipientEmail?: string;
  templateType: string;
  subject: string;
  status: string;
  errorMessage?: string;
  createdAt: string;
  repositoryId?: { name: string };
}

export default function NotificationsPage() {
  const [items, setItems] = React.useState<NotifRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/notifications?page=${page}&status=${statusFilter}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load notifications");
      setItems(json.data.notifications || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load notifications");
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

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
          <h1 className="text-xl font-semibold tracking-tight">Email Notifications</h1>
          <p className="text-xs text-slate-500">
            SMTP notification delivery history, deduplication tracking, and unverified recipient fallbacks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}>
            <option value="ALL">All Statuses</option>
            <option value="SENT">Sent</option>
            <option value="FAILED">Failed</option>
            <option value="UNAVAILABLE">Unavailable (No Verified Email)</option>
            <option value="PENDING">Pending</option>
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
        <EmptyState
          icon={<Bell className="h-8 w-8" />}
          title="No notifications sent yet"
          description="Developer alerts for conflicts, CI failures, security findings, and auto-merges will appear here."
        />
      ) : (
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-3">Subject</th>
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-4 py-3">Template</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((n) => (
                    <tr key={n._id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{n.subject}</div>
                        {n.errorMessage && (
                          <div className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                            {n.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        @{n.recipientUsername}
                        <div className="text-slate-400">{n.recipientEmail || "No verified email"}</div>
                      </td>
                      <td className="px-4 py-3">{n.templateType.replace(/_/g, " ")}</td>
                      <td className="px-4 py-3"><StatusBadge status={n.status} /></td>
                      <td className="px-4 py-3 text-slate-500">{formatDateTime(n.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} totalPages={meta.totalPages} total={meta.total} onPageChange={setPage} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
