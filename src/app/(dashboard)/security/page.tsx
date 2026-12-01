"use client";

import * as React from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { Pagination } from "@/components/shared/pagination";
import { useToast } from "@/components/shared/toast";

interface SecurityRow {
  _id: string;
  prNumber: number;
  source: string;
  ruleId: string;
  findingType: string;
  severity: string;
  title: string;
  description: string;
  file: string;
  line: number;
  remediationStatus: string;
  repositoryId?: { name: string; fullName: string };
}

export default function SecurityCenterPage() {
  const { toast } = useToast();
  const [findings, setFindings] = React.useState<SecurityRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = React.useState("ALL");
  const [severityFilter, setSeverityFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(
        `/api/security?page=${page}&source=${sourceFilter}&severity=${severityFilter}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load security findings");
      setFindings(json.data.findings || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load security findings");
    } finally {
      setLoading(false);
    }
  }, [page, sourceFilter, severityFilter]);

  React.useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function updateRemediation(id: string, remediationStatus: string) {
    const res = await fetch("/api/security", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, remediationStatus }),
    });
    if (res.ok) {
      toast({ title: `Finding marked ${remediationStatus}`, variant: "success" });
      await load();
    } else {
      const json = await res.json();
      toast({ title: "Update failed", description: json?.error?.message, variant: "error" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Security Center</h1>
          <p className="text-xs text-slate-500">
            Deterministic secret/static scanner findings (merge-blocking) clearly separated from AI-generated advisory suggestions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sourceFilter} onChange={(e) => { setPage(1); setSourceFilter(e.target.value); }}>
            <option value="ALL">All Sources</option>
            <option value="DETERMINISTIC">Deterministic Scanners Only</option>
            <option value="AI_ADVISORY">AI Advisory Only</option>
          </Select>
          <Select value={severityFilter} onChange={(e) => { setPage(1); setSeverityFilter(e.target.value); }}>
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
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
      ) : findings.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-8 w-8" />}
          title="No security findings"
          description="No deterministic or AI advisory findings match the selected filters."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Finding</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Remediation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {findings.map((f) => (
                  <tr key={f._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{f.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {f.repositoryId?.name} #{f.prNumber} • {f.ruleId}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={f.source === "AI_ADVISORY" ? "AI_ADVISORY" : "DETERMINISTIC"} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={f.severity} />
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {f.file}:{f.line}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={f.remediationStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <Select
                        value={f.remediationStatus}
                        onChange={(e) => updateRemediation(f._id, e.target.value)}
                        className="h-7 text-xs"
                      >
                        <option value="OPEN">Open</option>
                        <option value="ACKNOWLEDGED">Acknowledged</option>
                        <option value="RESOLVED">Resolved</option>
                        <option value="FALSE_POSITIVE">False Positive</option>
                      </Select>
                    </td>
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
