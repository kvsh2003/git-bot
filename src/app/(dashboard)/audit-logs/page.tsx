"use client";

import * as React from "react";
import { FileSearch, RefreshCw, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { formatDateTime } from "@/utils/format";

interface AuditRow {
  _id: string;
  actorEmail?: string;
  actorRole?: string;
  actorType: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: string;
  correlationId?: string;
  createdAt: string;
}

export default function AuditLogsPage() {
  const [logs, setLogs] = React.useState<AuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [outcome, setOutcome] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), outcome });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/audit-logs?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load audit logs");
      setLogs(json.data.auditLogs || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [page, outcome, search]);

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
          <h1 className="text-xl font-semibold tracking-tight">Security Audit Logs</h1>
          <p className="text-xs text-slate-500">
            Immutable administrative, webhook signature, merge, and policy change history.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => { setPage(1); setSearch(e.target.value); }}
            placeholder="Search by action, actor email, or resource..."
            className="pl-8"
          />
        </div>
        <Select value={outcome} onChange={(e) => { setPage(1); setOutcome(e.target.value); }}>
          <option value="ALL">All Outcomes</option>
          <option value="SUCCESS">Success</option>
          <option value="DENIED">Denied</option>
          <option value="FAILURE">Failure</option>
        </Select>
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : logs.length === 0 ? (
        <EmptyState icon={<FileSearch className="h-8 w-8" />} title="No audit logs found" description="Administrative and security events will be recorded here automatically." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Resource</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {logs.map((l) => (
                  <tr key={l._id}>
                    <td className="px-4 py-3 font-mono text-[11px] font-semibold">{l.action}</td>
                    <td className="px-4 py-3">
                      <div>{l.actorEmail || l.actorType}</div>
                      {l.actorRole && <div className="text-[10px] text-slate-400">{l.actorRole}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {l.resourceType} {l.resourceId ? `(${l.resourceId.slice(0, 12)})` : ""}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={l.outcome} /></td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={meta.totalPages} total={meta.total} onPageChange={setPage} />
        </Card>
      )}
    </div>
  );
}
