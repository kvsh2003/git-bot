"use client";

import * as React from "react";
import Link from "next/link";
import { GitPullRequest, RefreshCw, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { Pagination } from "@/components/shared/pagination";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { formatRelativeTime } from "@/utils/format";

interface PrRow {
  _id: string;
  prNumber: number;
  title: string;
  state: string;
  draft: boolean;
  authorUsername: string;
  sourceBranch: string;
  destinationBranch: string;
  conflictState: string;
  ciStatus: string;
  reviewStatus: string;
  aiReviewStatus: string;
  mergeEligibility: string;
  updatedAt: string;
  repositoryId?: { name: string; fullName: string };
}

export default function PullRequestsPage() {
  const [prs, setPrs] = React.useState<PrRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [stateFilter, setStateFilter] = React.useState("open");
  const [conflictFilter, setConflictFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "20",
        state: stateFilter,
        conflictState: conflictFilter,
      });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/pull-requests?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load Pull Requests");
      setPrs(json.data.pullRequests || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Pull Requests");
    } finally {
      setLoading(false);
    }
  }, [page, stateFilter, conflictFilter, search]);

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
          <h1 className="text-xl font-semibold tracking-tight">Pull Requests</h1>
          <p className="text-xs text-slate-500">
            Automated tracking of conflict status, CI checks, human approvals, Gemini AI reviews, and merge eligibility.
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
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search by title, branch, or author..."
            className="pl-8"
          />
        </div>
        <Select value={stateFilter} onChange={(e) => { setPage(1); setStateFilter(e.target.value); }}>
          <option value="ALL">All States</option>
          <option value="open">Open</option>
          <option value="merged">Merged</option>
          <option value="closed">Closed</option>
        </Select>
        <Select value={conflictFilter} onChange={(e) => { setPage(1); setConflictFilter(e.target.value); }}>
          <option value="ALL">All Conflict States</option>
          <option value="CONFLICT_DETECTED">Conflict Detected</option>
          <option value="RESOLUTION_REQUIRED">Resolution Required</option>
          <option value="NO_CONFLICT">No Conflict</option>
          <option value="ANALYSIS_PENDING">Analysis Pending</option>
        </Select>
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : prs.length === 0 ? (
        <EmptyState
          icon={<GitPullRequest className="h-8 w-8" />}
          title="No Pull Requests match your filters"
          description="Open or update a Pull Request on a connected repository to trigger automated analysis."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Pull Request</th>
                  <th className="px-4 py-3">Branches</th>
                  <th className="px-4 py-3">Conflicts</th>
                  <th className="px-4 py-3">CI / Reviews</th>
                  <th className="px-4 py-3">AI Review</th>
                  <th className="px-4 py-3">Eligibility</th>
                  <th className="px-4 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {prs.map((pr) => (
                  <tr key={pr._id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                    <td className="px-4 py-3">
                      <Link
                        href={`/pull-requests/${pr._id}`}
                        className="font-semibold text-slate-900 hover:text-orange-600 dark:text-slate-100 dark:hover:text-orange-400"
                      >
                        {pr.repositoryId?.name || "Repo"} #{pr.prNumber} — {pr.title}
                      </Link>
                      <div className="text-[11px] text-slate-500">
                        @{pr.authorUsername} {pr.draft ? "• Draft" : ""} • {pr.state}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {pr.sourceBranch} → {pr.destinationBranch}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={pr.conflictState} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={pr.ciStatus} />
                        <StatusBadge status={pr.reviewStatus} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={pr.aiReviewStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={pr.mergeEligibility} />
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatRelativeTime(pr.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={page}
            totalPages={meta.totalPages}
            total={meta.total}
            onPageChange={setPage}
          />
        </Card>
      )}
    </div>
  );
}
