"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-56 items-center justify-center text-xs text-slate-400">
      {message}
    </div>
  );
}

export function DailyPrActivityChart({
  data,
}: {
  data: Array<{ date: string; opened: number; merged: number; conflicted: number }>;
}) {
  if (!data || data.length === 0) {
    return <EmptyChart message="No Pull Request activity recorded in this period." />;
  }
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
          <YAxis tick={{ fontSize: 11 }} stroke="#64748b" allowDecimals={false} />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0f172a",
              borderColor: "#1e293b",
              color: "#f8fafc",
              fontSize: 12,
              borderRadius: 6,
            }}
          />
          <Area type="monotone" dataKey="opened" name="Opened" stroke="#0ea5e9" fill="#0ea5e9" fillOpacity={0.14} />
          <Area type="monotone" dataKey="merged" name="Merged" stroke="#10b981" fill="#10b981" fillOpacity={0.14} />
          <Area type="monotone" dataKey="conflicted" name="Conflicted" stroke="#f97316" fill="#f97316" fillOpacity={0.14} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function WeeklyMergeRateChart({
  data,
}: {
  data: Array<{ week: string; total: number; succeeded: number; successRate: number }>;
}) {
  if (!data || data.length === 0) {
    return <EmptyChart message="No merge attempts recorded in this period." />;
  }
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
          <XAxis dataKey="week" tick={{ fontSize: 11 }} stroke="#64748b" />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} stroke="#64748b" unit="%" />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0f172a",
              borderColor: "#1e293b",
              color: "#f8fafc",
              fontSize: 12,
              borderRadius: 6,
            }}
          />
          <Line type="monotone" dataKey="successRate" name="Success Rate %" stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SimpleBarChart({
  data,
  xKey,
  yKey,
  label,
  color = "#f97316",
  emptyMessage = "No data available yet.",
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  yKey: string;
  label: string;
  color?: string;
  emptyMessage?: string;
}) {
  if (!data || data.length === 0) {
    return <EmptyChart message={emptyMessage} />;
  }
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11 }} stroke="#64748b" />
          <YAxis tick={{ fontSize: 11 }} stroke="#64748b" allowDecimals={false} />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0f172a",
              borderColor: "#1e293b",
              color: "#f8fafc",
              fontSize: 12,
              borderRadius: 6,
            }}
          />
          <Bar dataKey={yKey} name={label} fill={color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

