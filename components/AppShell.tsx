"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  BookOpen,
  Archive,
  CalendarClock,
  Compass,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Settings,
  X,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Daily Dashboard", shortLabel: "Today", icon: LayoutDashboard },
  { href: "/study", label: "Study", shortLabel: "Study", icon: BookOpen },
  { href: "/tutor", label: "6-Gem Tutor", shortLabel: "6-Gem", icon: Compass },
  { href: "/deadlines", label: "Deadlines", shortLabel: "Deadlines", icon: CalendarClock },
  { href: "/vault", label: "Vault", shortLabel: "Vault", icon: Archive },
  { href: "/weakness-logs", label: "Weakness Logs", shortLabel: "Weakness", icon: AlertTriangle },
];

/**
 * Layout heights shared with child pages (e.g. the tutor chat) via CSS variables:
 *   --mobile-header-h : sticky top header incl. notch safe area
 *   --mobile-nav-h    : fixed bottom tab bar incl. home-indicator safe area
 */
const LAYOUT_VARS = {
  "--mobile-header-h": "calc(3.5rem + env(safe-area-inset-top, 0px))",
  "--mobile-nav-h": "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
} as CSSProperties;

// Set NEXT_PUBLIC_FEEDBACK_URL (e.g. "mailto:you@gmail.com?subject=Cadence%20feedback" or "sms:+15551234567")
// to show a "Send feedback" link. It stays hidden when unset.
const FEEDBACK_URL = process.env.NEXT_PUBLIC_FEEDBACK_URL;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, loading, authError, isConfigured, signIn, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Keep the mobile drawer predictable for keyboard and assistive-technology users.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);

  // Also close the drawer when navigation happens outside its own links.
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const isActiveRoute = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const renderNavLinks = (onNavigate?: () => void) => (
    <nav className="space-y-1" aria-label="Primary Navigation">
      {NAV_ITEMS.map((item) => {
        const active = isActiveRoute(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors ${
              active
                ? "border-[#27272A] bg-[#111114] text-zinc-100"
                : "border-transparent text-zinc-400 hover:bg-[#111114] hover:text-zinc-100"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0 text-zinc-400" />
            <span className="truncate font-medium">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  const renderAuthPanel = () => (
    <div className="space-y-2.5">
      {!isConfigured ? (
        <p className="rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-zinc-400">
          Firebase is not configured.
        </p>
      ) : null}

      {loading ? (
        <div className="h-10 animate-pulse rounded-lg border border-[#27272A] bg-[#111114]" />
      ) : user ? (
        <div className="rounded-lg border border-[#27272A] bg-[#111114] p-3">
          <div className="flex items-center gap-2.5">
            {user.photoURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.photoURL}
                alt={user.displayName ?? "Student avatar"}
                className="h-8 w-8 rounded-full border border-[#27272A] object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#27272A] bg-[#18181B] text-xs font-semibold text-zinc-300">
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
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-[#18181B] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5 text-zinc-400" />
            Sign out
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void signIn()}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-3 py-2 text-xs font-medium text-zinc-950 transition-colors hover:bg-white"
        >
          <LogIn className="h-3.5 w-3.5" />
          Sign in with Google
        </button>
      )}

      {authError ? (
        <p className="rounded-lg border border-red-900/50 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
          {authError}
        </p>
      ) : null}
    </div>
  );

  const settingsLink = (
    <Link
      href="/settings"
      onClick={() => setMobileMenuOpen(false)}
      className="mb-1 flex items-center gap-2 px-3 py-1.5 text-xs text-zinc-500 transition-colors hover:text-zinc-200"
    >
      <Settings className="h-3.5 w-3.5" />
      Settings
    </Link>
  );

  const feedbackLink = FEEDBACK_URL ? (
    <a
      href={FEEDBACK_URL}
      className="mb-2 block px-3 py-1.5 text-xs text-zinc-500 transition-colors hover:text-zinc-200"
    >
      Send feedback
    </a>
  ) : null;

  return (
    <div
      style={LAYOUT_VARS}
      className="min-h-[100dvh] overflow-x-hidden bg-[#09090B] text-zinc-100"
    >
      <div className="flex min-h-[100dvh]">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-[#27272A] bg-[#09090B] px-4 py-6 lg:sticky lg:top-0 lg:flex lg:h-screen">
          <div className="mb-8 flex items-center gap-2.5 px-3">
            <Compass className="h-4 w-4 text-zinc-400" />
            <span className="text-base font-semibold tracking-tight text-white">
              Cadence
            </span>
          </div>

          <div className="flex-1 overflow-y-auto">{renderNavLinks()}</div>

          <div className="mt-4">{settingsLink}{feedbackLink}{renderAuthPanel()}</div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile Header */}
          <header className="sticky top-0 z-30 flex h-[var(--mobile-header-h)] items-center justify-between border-b border-[#27272A] bg-[#09090B]/95 px-4 pt-[env(safe-area-inset-top,0px)] backdrop-blur lg:hidden">
            <div className="flex items-center gap-2.5">
              <Compass className="h-4 w-4 text-zinc-400" />
              <span className="text-sm font-semibold text-white">Cadence</span>
            </div>

            <div className="flex items-center gap-2">
              {!loading && !user ? (
                <button
                  type="button"
                  onClick={() => void signIn()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign in
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setMobileMenuOpen((open) => !open)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#27272A] text-zinc-300"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-navigation-drawer"
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </header>

          {/* Mobile Drawer */}
          <div
            id="mobile-navigation-drawer"
            hidden={!mobileMenuOpen}
            className="border-b border-[#27272A] bg-[#09090B] p-4 lg:hidden"
          >
            {renderNavLinks(() => setMobileMenuOpen(false))}
            <div className="mt-4">{settingsLink}{feedbackLink}{renderAuthPanel()}</div>
          </div>

          <main className="mx-auto w-full max-w-6xl flex-1 px-3.5 pt-4 pb-[calc(var(--mobile-nav-h)+1rem)] sm:px-6 sm:pt-6 lg:px-8 lg:py-8">
            {children}
          </main>

          {/* Mobile Bottom Tab Bar */}
          <nav
            aria-label="Mobile Navigation"
            className="fixed inset-x-0 bottom-0 z-40 grid h-[var(--mobile-nav-h)] grid-cols-6 border-t border-[#27272A] bg-[#09090B]/95 px-1.5 pt-1.5 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur lg:hidden"
          >
            {NAV_ITEMS.map((item) => {
              const active = isActiveRoute(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-medium transition-colors ${
                    active ? "bg-[#111114] text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{item.shortLabel}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
