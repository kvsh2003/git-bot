"use client";

import * as React from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { GitBranch, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [githubOAuthEnabled, setGithubOAuthEnabled] = React.useState(false);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get("error");
    if (authErr) {
      Promise.resolve().then(() =>
        setError("Invalid administrator credentials or inactive account.")
      );
    }
    let active = true;
    fetch("/api/auth/providers")
      .then((r) => (r.ok ? r.json() : null))
      .then((providers) => {
        if (active && providers && typeof providers === "object" && "github" in providers) {
          setGithubOAuthEnabled(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleCredentialsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await signIn("credentials", {
        email,
        password,
        redirect: false,
      });
      if (res?.error) {
        setError("Invalid email or password, or account is not active.");
      } else {
        router.push("/dashboard");
        router.refresh();
      }
    } catch {
      setError("Authentication failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-[#090d16]">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <Image
            src="/logo/kaishi-logo.png"
            alt="Kaishi AI DevOps"
            width={52}
            height={52}
            priority
            className="h-13 w-13 rounded-xl object-cover shadow-sm"
          />
          <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Kaishi AI DevOps
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Enterprise GitHub Pull Request Automation & AI Code Review Platform
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Administrator Sign In</CardTitle>
            <CardDescription>
              Sign in with your administrator email and password. GitHub App integration is configured inside the dashboard after login.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCredentialsSubmit} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Admin Email
                </label>
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@kaishi-innovations.com"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Password
                </label>
                <Input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                />
              </div>

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </div>
              )}

              <Button type="submit" variant="accent" className="w-full" disabled={loading}>
                <Lock className="h-3.5 w-3.5" />
                {loading ? "Signing in..." : "Sign In as Administrator"}
              </Button>
            </form>

            {githubOAuthEnabled && (
              <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={loading}
                  onClick={() => signIn("github", { callbackUrl: "/dashboard" })}
                >
                  <GitBranch className="h-4 w-4" />
                  Continue with GitHub Workspace OAuth
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          Admin-Only Access • Configure GitHub Inside Dashboard • Kaishi Innovations
        </div>
      </div>
    </div>
  );
}
