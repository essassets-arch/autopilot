'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Gamepad2, LogOut, Menu, Moon, Settings, Sun, X } from 'lucide-react';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { ADMIN_SETTINGS_ITEM, PUBLISHER_HUB_PAGES } from '@/lib/navigation';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ES';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function PublisherShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { session, loading, error, hasPermission, refreshSession, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('ess_theme');
      if (saved === 'dark' || saved === 'light') {
        setTheme(saved);
        document.documentElement.setAttribute('data-theme', saved);
      } else {
        document.documentElement.setAttribute('data-theme', 'light');
      }
    } catch {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      window.localStorage.setItem('ess_theme', next);
    } catch {
      // Ignore storage failures
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 p-6">
        <div className="ess-card h-14 animate-pulse" />
        <LoadingCards count={4} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-lg">
          <ErrorBlock
            title="Unable to verify session"
            message={error}
            onRetry={() => void refreshSession()}
          />
        </div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const visibleHubPages = PUBLISHER_HUB_PAGES.filter(
    (item) => !item.permission || hasPermission(item.permission),
  );

  const canSeeSettings =
    hasPermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE) ||
    hasPermission(PERMISSIONS.PUBLISHER_AUDIT_READ) ||
    hasPermission(PERMISSIONS.PUBLISHER_READ);

  const navContent = (
    <>
      <div className="ess-brand">
        <Link
          href="/super-admin/publisher"
          onClick={() => setMobileMenuOpen(false)}
          className="flex flex-1 items-center gap-3"
        >
          <div className="ess-logo">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div>
            <b className="block text-[18px] leading-tight text-[var(--ink)]">Publisher Hub</b>
            <small className="block text-xs text-[var(--muted)]">ESS Super Admin</small>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="ess-menu-btn h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)] text-[var(--ink)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex flex-1 flex-col gap-1" aria-label="Primary">
        <div className="ess-nav-group">Publisher Hub</div>
        {visibleHubPages.map((item) => {
          const active =
            item.href === '/super-admin/publisher'
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileMenuOpen(false)}
              title={item.description}
              className={`ess-nav-link ${active ? 'is-active' : ''}`}
            >
              <span className="ess-nav-num">{item.num}</span>
              <span className="truncate text-[14px]">{item.label}</span>
            </Link>
          );
        })}

        {canSeeSettings && (
          <>
            <div className="ess-nav-group">ESS Administration</div>
            <Link
              href={ADMIN_SETTINGS_ITEM.href}
              onClick={() => setMobileMenuOpen(false)}
              className={`ess-nav-link ${
                pathname === ADMIN_SETTINGS_ITEM.href ||
                pathname.startsWith(`${ADMIN_SETTINGS_ITEM.href}/`)
                  ? 'is-active'
                  : ''
              }`}
            >
              <Settings className="h-4 w-4 shrink-0 opacity-75" />
              <span className="truncate text-[14px]">{ADMIN_SETTINGS_ITEM.label}</span>
            </Link>
          </>
        )}
      </nav>

      <div className="ess-user-card">
        <div className="ess-avatar">{getInitials(session.user.name)}</div>
        <div className="min-w-0">
          <b className="block truncate text-sm text-[var(--ink)]">{session.user.name}</b>
          <span className="block truncate text-xs text-[var(--muted)]">{session.user.email}</span>
          <span className="ess-pill ess-pill-blue mt-1 px-2.5 py-0 text-[11px]">
            {session.roles[0] ?? 'ADMIN'}
          </span>
        </div>
      </div>
    </>
  );

  return (
    <div className="ess-shell">
      {/* Desktop Floating Sidebar */}
      <aside className="ess-sidebar ess-sidebar-desktop" aria-label="Primary Navigation">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0e1730]/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="ess-sidebar relative z-10 m-2.5 h-[calc(100dvh-20px)] w-[280px]"
            aria-label="Mobile Navigation"
          >
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="ess-main">
        <header className="ess-topbar">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="ess-btn ess-menu-btn px-3"
          >
            <Menu className="h-4 w-4" />
          </button>
          <h2 className="m-0 flex-1 truncate text-[15px] font-bold text-[var(--ink)]">
            ESS Publisher Control Center
          </h2>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="ess-btn"
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            <span className="hidden sm:inline">Theme</span>
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="ess-btn"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </header>

        <main className="flex min-w-0 flex-col gap-4">{children}</main>
      </div>
    </div>
  );
}
