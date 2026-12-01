"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { signOut } from "next-auth/react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileSearch,
  FolderGit2,
  GitMerge,
  GitPullRequest,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plug,
  Search,
  Settings,
  ShieldAlert,
  Sliders,
  Sparkles,
  Sun,
  Users,
  X,
} from "lucide-react";
import type { SessionUser } from "@/types";
import { cn } from "@/utils/cn";
import { Badge } from "@/components/ui/badge";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, group: "Core" },
  { label: "Organizations", href: "/organizations", icon: Building2, group: "Core" },
  { label: "Repositories", href: "/repositories", icon: FolderGit2, group: "Core" },
  { label: "Pull Requests", href: "/pull-requests", icon: GitPullRequest, group: "Automation" },
  { label: "Merge Conflicts", href: "/conflicts", icon: GitMerge, group: "Automation" },
  { label: "AI Reviews", href: "/ai-reviews", icon: Sparkles, group: "Automation" },
  { label: "Security Center", href: "/security", icon: ShieldAlert, group: "Automation" },
  { label: "Automation Rules", href: "/automation", icon: Sliders, group: "Operations" },
  { label: "Developers", href: "/developers", icon: Users, group: "Operations" },
  { label: "Notifications", href: "/notifications", icon: Bell, group: "Operations" },
  { label: "Background Jobs", href: "/jobs", icon: Cpu, group: "Operations" },
  { label: "Analytics", href: "/analytics", icon: BarChart3, group: "Insights" },
  { label: "Activity Feed", href: "/activity", icon: Activity, group: "Insights" },
  { label: "Audit Logs", href: "/audit-logs", icon: FileSearch, group: "Insights" },
  { label: "Integrations", href: "/integrations", icon: Plug, group: "Platform" },
  { label: "Settings", href: "/settings", icon: Settings, group: "Platform" },
];

export function DashboardShell({
  user,
  killSwitchActive,
  children,
}: {
  user: SessionUser;
  killSwitchActive: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [cmdQuery, setCmdQuery] = React.useState("");

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const segments = pathname.split("/").filter(Boolean);
  const filteredNav = NAV_ITEMS.filter((item) =>
    item.label.toLowerCase().includes(cmdQuery.toLowerCase())
  );

  const groupedNav = React.useMemo(() => {
    const groups = new Map<string, NavItem[]>();
    for (const item of NAV_ITEMS) {
      const list = groups.get(item.group) || [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, []);

  const SidebarContent = (
    <div className="flex h-full flex-col bg-slate-50/90 dark:bg-slate-950">
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-3.5 dark:border-slate-800">
        <Link href="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
          <Image
            src="/logo/kaishi-logo.png"
            alt="Kaishi AI DevOps"
            width={30}
            height={30}
            className="h-7 w-7 shrink-0 rounded-md object-cover"
          />
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Kaishi AI DevOps
              </div>
              <div className="truncate text-[10px] font-medium text-slate-500">
                Kaishi Innovations
              </div>
            </div>
          )}
        </Link>
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="hidden rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 lg:inline-flex dark:hover:bg-slate-800 dark:hover:text-slate-200"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-4">
        {groupedNav.map(([group, items]) => (
          <div key={group}>
            {!collapsed && (
              <div className="mb-1.5 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {group}
              </div>
            )}
            <div className="space-y-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                const active =
                  pathname === item.href ||
                  (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors",
                      active
                        ? "bg-slate-900 text-white dark:bg-slate-800 dark:text-white"
                        : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        active ? "text-orange-400" : "text-slate-400"
                      )}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-200 p-3 dark:border-slate-800">
        <div className={cn("flex items-center gap-2.5", collapsed && "justify-center")}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white dark:bg-orange-600">
            {user.name.slice(0, 2).toUpperCase()}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                {user.name}
              </div>
              <div className="truncate text-[10px] text-slate-500">
                {user.role.replace(/_/g, " ")}
              </div>
            </div>
          )}
          {!collapsed && (
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-white dark:bg-[#090d16]">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 border-r border-slate-200 transition-all duration-200 lg:block dark:border-slate-800",
          collapsed ? "w-16" : "w-60"
        )}
      >
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 border-r border-slate-200 dark:border-slate-800">
            {SidebarContent}
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {killSwitchActive && (
          <div className="flex items-center justify-center gap-2 bg-red-600 px-4 py-2 text-xs font-medium text-white">
            <AlertTriangle className="h-3.5 w-3.5" />
            Emergency Automation Kill Switch is ACTIVE — all automatic merges are blocked.
            <Link href="/automation" className="underline">
              Manage
            </Link>
          </div>
        )}

        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-sm lg:px-6 dark:border-slate-800 dark:bg-[#090d16]/90">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs">
              <Link
                href="/dashboard"
                className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              >
                Kaishi
              </Link>
              {segments.map((seg, i) => (
                <React.Fragment key={seg + i}>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                  <span className="font-medium capitalize text-slate-800 dark:text-slate-200">
                    {seg.length > 20 ? `${seg.slice(0, 8)}…` : seg.replace(/-/g, " ")}
                  </span>
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCmdOpen(true)}
              className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quick Jump...</span>
              <kbd className="hidden rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] sm:inline dark:border-slate-700 dark:bg-slate-950">
                ⌘K
              </kbd>
            </button>

            <Badge variant="outline" className="hidden md:inline-flex">
              {user.role.replace(/_/g, " ")}
            </Badge>

            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900"
              aria-label="Toggle theme"
            >
              <Sun className="hidden h-4 w-4 dark:block" />
              <Moon className="block h-4 w-4 dark:hidden" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>

      {/* Global Command Search Modal (Cmd+K) */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 px-4 pt-24 backdrop-blur-[2px]"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to page or tool..."
                className="flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
              />
              <button
                onClick={() => setCmdOpen(false)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="Close search"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {filteredNav.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-slate-500">
                  No matching destinations
                </div>
              ) : (
                filteredNav.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.href}
                      onClick={() => {
                        router.push(item.href);
                        setCmdOpen(false);
                        setCmdQuery("");
                      }}
                      className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 text-slate-400" />
                        <span className="font-medium">{item.label}</span>
                      </span>
                      <span className="text-[10px] text-slate-400">{item.group}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
