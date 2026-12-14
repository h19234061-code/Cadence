"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

interface NavItem {
  href: string;
  label: string;
  description: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Daily Dashboard",
    description: "Cold Review & evening missions",
    icon: LayoutDashboard,
  },
  {
    href: "/tutor",
    label: "6-Gem Tutor",
    description: "Levels 1–5 & Post-L5 modes",
    icon: Sparkles,
  },
  {
    href: "/deadlines",
    label: "Deadlines",
    description: "Backward schedule & recall",
    icon: CalendarClock,
  },
  {
    href: "/weakness-logs",
    label: "Weakness Logs",
    description: "Mistake hooks & recovery",
    icon: AlertTriangle,
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, loading, authError, isConfigured, signIn, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isActiveRoute = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const renderNavLinks = (onNavigate?: () => void) => (
    <nav className="space-y-1.5" aria-label="Primary Navigation">
      {NAV_ITEMS.map((item) => {
        const active = isActiveRoute(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={`group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition-all border ${
              active
                ? "border-cyan-500/30 bg-cyan-500/10 text-zinc-50 shadow-[0_0_24px_-12px_rgba(34,211,238,0.65)]"
                : "border-transparent text-zinc-400 hover:border-white/[0.06] hover:bg-white/[0.03] hover:text-zinc-100"
            }`}
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                active
                  ? "border-cyan-400/30 bg-cyan-400/15 text-cyan-300"
                  : "border-white/[0.06] bg-white/[0.02] text-zinc-400 group-hover:text-zinc-200"
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{item.label}</span>
              <span className="block truncate text-[11px] text-zinc-500">
                {item.description}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );

  const renderAuthPanel = () => (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
      <div className="mb-2.5 flex items-center justify-between text-[11px] font-medium text-zinc-400">
        <span className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              isConfigured ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {isConfigured ? "Firebase Connected" : "Firebase Unconfigured"}
        </span>
        <ShieldCheck className="h-3.5 w-3.5 text-zinc-500" />
      </div>

      {loading ? (
        <div className="h-9 animate-pulse rounded-lg bg-white/[0.06]" />
      ) : user ? (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5">
            {user.photoURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.photoURL}
                alt={user.displayName ?? "Student avatar"}
                className="h-8 w-8 rounded-full border border-white/10 object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/15 text-xs font-semibold text-cyan-300">
                {(user.displayName ?? user.email ?? "C").charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-zinc-100">
                {user.displayName ?? "Cadence Student"}
              </p>
              <p className="truncate text-[11px] text-zinc-500">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void signIn()}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
        >
          <LogIn className="h-3.5 w-3.5" />
          Sign in with Google
        </button>
      )}

      {authError ? (
        <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
          {authError}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#07090e] text-zinc-100">
      {/* Subtle radial atmospheric glow */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.07),transparent_38%),radial-gradient(circle_at_bottom_right,rgba(139,92,246,0.06),transparent_40%)]" />

      <div className="relative flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-72 shrink-0 flex-col border-r border-white/[0.07] bg-[#0b0f17]/95 px-4 py-5 backdrop-blur-xl lg:sticky lg:top-0 lg:flex lg:h-screen">
          <div className="mb-6 flex items-center gap-3 px-1.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/20 to-violet-500/20 text-cyan-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight text-white">
                  Cadence
                </span>
                <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                  5-LVL
                </span>
              </div>
              <p className="text-[11px] text-zinc-500">Study Planner & AI Mastery</p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">{renderNavLinks()}</div>

          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-[11px] text-zinc-400">
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Daily Load Guardrails
              </p>
              <div className="flex items-center justify-between py-0.5">
                <span>Evening study cap</span>
                <span className="font-mono text-zinc-200">3 tasks</span>
              </div>
              <div className="flex items-center justify-between py-0.5">
                <span>Progression cap</span>
                <span className="font-mono text-zinc-200">2 levels/day</span>
              </div>
              <div className="flex items-center justify-between py-0.5">
                <span>Rollover cap</span>
                <span className="font-mono text-zinc-200">2 tasks/day</span>
              </div>
            </div>

            {renderAuthPanel()}
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile Header */}
          <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.07] bg-[#0b0f17]/90 px-4 py-3 backdrop-blur-xl lg:hidden">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/30 bg-cyan-500/15 text-cyan-300">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <span className="text-sm font-semibold text-white">Cadence</span>
                <span className="ml-2 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  5-LVL
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!loading && !user ? (
                <button
                  type="button"
                  onClick={() => void signIn()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign in
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setMobileMenuOpen((open) => !open)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-zinc-200"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </header>

          {/* Mobile Drawer */}
          {mobileMenuOpen ? (
            <div className="border-b border-white/[0.08] bg-[#0b0f17] p-4 lg:hidden">
              {renderNavLinks(() => setMobileMenuOpen(false))}
              <div className="mt-4">{renderAuthPanel()}</div>
            </div>
          ) : null}

          {/* Top Bar (Desktop) */}
          <div className="hidden items-center justify-between border-b border-white/[0.06] bg-[#090d15]/70 px-8 py-3.5 backdrop-blur-md lg:flex">
            <div className="flex items-center gap-3 text-xs text-zinc-400">
              <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Workspace
              </span>
              <span className="text-zinc-600">/</span>
              <span className="font-medium text-zinc-200">
                {NAV_ITEMS.find((n) => isActiveRoute(n.href))?.label ?? "Cadence"}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                Yellow Card Fairness Active
              </span>
              {user ? (
                <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-xs text-zinc-300">
                  Signed in as <strong className="font-medium text-white">{user.displayName ?? user.email}</strong>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void signIn()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Google Sign-In
                </button>
              )}
            </div>
          </div>

          <main className="mx-auto w-full max-w-6xl flex-1 px-3.5 pt-4 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
            {children}
          </main>

          {/* Mobile Sticky Bottom Tab Bar */}
          <nav
            aria-label="Mobile Navigation"
            className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-white/[0.08] bg-[#0b0f17]/95 px-1.5 py-1.5 backdrop-blur-xl lg:hidden"
          >
            {NAV_ITEMS.map((item) => {
              const active = isActiveRoute(item.href);
              const Icon = item.icon;
              const shortLabel =
                item.href === "/"
                  ? "Today"
                  : item.href === "/tutor"
                  ? "6-Gem"
                  : item.href === "/deadlines"
                  ? "Deadlines"
                  : "Weakness";
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-cyan-500/15 text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{shortLabel}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
