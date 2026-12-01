"use client";

import * as React from "react";
import Link from "next/link";
import { FolderGit2, RefreshCw, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { Pagination } from "@/components/shared/pagination";
import { EmptyState, ErrorState, Skeleton } from "@/components/shared/states";
import { formatRelativeTime } from "@/utils/format";

interface RepoRow {
  _id: string;
  name: string;
  fullName: string;
  language?: string;
  visibility: string;
  defaultBranch: string;
  authorized: boolean;
  automationMode: string;
  automationPaused: boolean;
  policyOnboardingStatus: string;
  openPrCount: number;
  activeConflictCount: number;
  lastActivityAt?: string;
}

export default function RepositoriesPage() {
  const [repos, setRepos] = React.useState<RepoRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [mode, setMode] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [meta, setMeta] = React.useState({ total: 0, totalPages: 1 });

  const load = React.useCallback(async () => {
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "20",
        automationMode: mode,
      });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/repositories?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load repositories");
      setRepos(json.data.repositories || []);
      setMeta({ total: json.meta?.total || 0, totalPages: json.meta?.totalPages || 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load repositories");
    } finally {
      setLoading(false);
    }
  }, [page, mode, search]);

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
          <h1 className="text-xl font-semibold tracking-tight">Repositories</h1>
          <p className="text-xs text-slate-500">
            Authorized repositories synchronized via GitHub App installations. Every repository defaults to Monitoring Only.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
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
            placeholder="Search repositories by name or language..."
            className="pl-8"
          />
        </div>
        <Select
          value={mode}
          onChange={(e) => {
            setPage(1);
            setMode(e.target.value);
          }}
        >
          <option value="ALL">All Automation Modes</option>
          <option value="MONITORING_ONLY">Monitoring Only</option>
          <option value="CONFLICT_DETECTION_NOTIFY">Conflict Detection & Notify</option>
          <option value="AI_REVIEW_MANUAL_MERGE">AI Review & Manual Merge</option>
          <option value="AUTOMATIC_MERGE">Automatic Merge</option>
        </Select>
      </div>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : repos.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 className="h-8 w-8" />}
          title="No repositories found"
          description="Synchronize your GitHub App installation from Organizations or adjust your filter."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Repository</th>
                  <th className="px-4 py-3">Visibility / Branch</th>
                  <th className="px-4 py-3">Automation Mode</th>
                  <th className="px-4 py-3">Policy Onboarding</th>
                  <th className="px-4 py-3">Open PRs</th>
                  <th className="px-4 py-3">Conflicts</th>
                  <th className="px-4 py-3">Last Activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {repos.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                    <td className="px-4 py-3">
                      <Link
                        href={`/repositories/${r._id}`}
                        className="font-semibold text-slate-900 hover:text-orange-600 dark:text-slate-100 dark:hover:text-orange-400"
                      >
                        {r.fullName}
                      </Link>
                      <div className="text-[11px] text-slate-500">{r.language || "Unknown language"}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="capitalize">{r.visibility}</span> •{" "}
                      <code className="font-mono text-[11px]">{r.defaultBranch}</code>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={r.automationMode} />
                        {r.automationPaused && <StatusBadge status="SUSPENDED" />}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.policyOnboardingStatus} />
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">{r.openPrCount}</td>
                    <td className="px-4 py-3 font-mono font-semibold">
                      <span className={r.activeConflictCount > 0 ? "text-red-600" : ""}>
                        {r.activeConflictCount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatRelativeTime(r.lastActivityAt)}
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
