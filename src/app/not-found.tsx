import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 text-center dark:bg-slate-950">
      <p className="font-mono text-xs font-semibold uppercase tracking-widest text-orange-600">
        404 — Not Found
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
        Resource not found
      </h1>
      <p className="mt-2 max-w-sm text-sm text-slate-500 dark:text-slate-400">
        The requested page or repository resource does not exist or is outside your access scope.
      </p>
      <div className="mt-6">
        <Link href="/dashboard">
          <Button variant="accent">Back to Dashboard</Button>
        </Link>
      </div>
    </div>
  );
}

