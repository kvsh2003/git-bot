"use client";

import * as React from "react";

export interface UseApiQueryResult<T> {
  data: T | null;
  meta: { page: number; limit: number; total: number; totalPages: number };
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useApiQuery<T>(url: string | null): UseApiQueryResult<T> {
  const [data, setData] = React.useState<T | null>(null);
  const [meta, setMeta] = React.useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = React.useState<boolean>(Boolean(url));
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);

  const refetch = React.useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  React.useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let active = true;

    async function run() {
      try {
        const res = await fetch(url!, { signal: controller.signal });
        const json = await res.json();
        if (!active) return;
        if (!res.ok) {
          throw new Error(json?.error?.message || "Request failed");
        }
        setData(json.data as T);
        setMeta({
          page: json.meta?.page ?? 1,
          limit: json.meta?.limit ?? 20,
          total: json.meta?.total ?? 0,
          totalPages: json.meta?.totalPages ?? 1,
        });
        setError(null);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Failed to load data");
      } finally {
        if (active) setLoading(false);
      }
    }

    void run();

    return () => {
      active = false;
      controller.abort();
    };
  }, [url, version]);

  return { data, meta, loading, error, refetch };
}

