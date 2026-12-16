'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Blocks,
  Gamepad2,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { NotificationBell } from '@/components/shell/NotificationBell';
import {
  ADMIN_SETTINGS_ITEM,
  PUBLISHER_HUB_PAGES,
  PUBLISHER_NAV_ZONES,
  type NavIconKey,
} from '@/lib/navigation';

function renderNavIcon(icon: NavIconKey) {
  const cls = 'h-4 w-4 shrink-0 opacity-85';
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard className={cls} />;
    case 'games':
      return <Gamepad2 className={cls} />;
    case 'live_ops':
      return <Activity className={cls} />;
    case 'admob':
      return <Layers className={cls} />;
    case 'unity_ads':
      return <Blocks className={cls} />;
    case 'ad_controls':
      return <SlidersHorizontal className={cls} />;
    case 'analytics':
      return <BarChart3 className={cls} />;
    case 'players':
      return <Wallet className={cls} />;
    case 'safety':
      return <ShieldCheck className={cls} />;
    case 'google_play':
      return <Store className={cls} />;
    default:
      return <Settings className={cls} />;
  }
}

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

  const visibleZones = PUBLISHER_NAV_ZONES.map((zone) => ({
    ...zone,
    items: zone.items.filter((item) => !item.permission || hasPermission(item.permission)),
  })).filter((zone) => zone.items.length > 0);
  void PUBLISHER_HUB_PAGES;

  const canSeeSettings =
    hasPermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE) ||
    hasPermission(PERMISSIONS.PUBLISHER_AUDIT_READ) ||
    hasPermission(PERMISSIONS.PUBLISHER_READ);

  const renderNavContent = (isMobileDrawer: boolean) => (
    <>
      <div className="ess-brand">
        <Link
          href="/super-admin/publisher"
          onClick={() => setMobileMenuOpen(false)}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <div className="ess-logo">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <b className="block truncate text-[18px] leading-tight text-[var(--ink)]">Publisher Hub</b>
            <small className="block truncate text-xs text-[var(--muted)]">ESS Super Admin</small>
          </div>
        </Link>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="relative z-10 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[var(--ink)] hover:bg-[var(--blue-s)]"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="flex flex-1 flex-col gap-0.5" aria-label="Primary">
        {visibleZones.map((zone) => (
          <div key={zone.id} className="flex flex-col gap-0.5">
            <div className="ess-nav-group">{zone.label}</div>
            {zone.items.map((item) => {
              const active =
                item.href === '/super-admin/publisher'
                  ? pathname === item.href
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`ess-nav-link ${active ? 'is-active' : ''}`}
                >
                  {renderNavIcon(item.icon)}
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}

        {canSeeSettings && (
          <div className="flex flex-col gap-0.5">
            <div className="ess-nav-group">System</div>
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
              <Settings className="h-4 w-4 shrink-0 opacity-85" />
              <span className="truncate">{ADMIN_SETTINGS_ITEM.label}</span>
            </Link>
          </div>
        )}
      </nav>

      <div className="ess-user-wrap">
        <div className="ess-user-card">
          <div className="ess-avatar">{getInitials(session.user.name)}</div>
          <div className="min-w-0 flex-1">
            <b className="block truncate text-[13px] leading-tight text-[var(--ink)]">
              {session.user.name}
            </b>
            <span className="block truncate text-[11px] text-[var(--muted)]">
              {session.user.email}
            </span>
          </div>
          <span className="ess-pill ess-pill-blue shrink-0 px-2 py-0 text-[10px]">
            {session.roles[0] === 'SUPER_ADMIN' ? 'ADMIN' : session.roles[0] ?? 'USER'}
          </span>
        </div>
      </div>
    </>
  );

  return (
    <div className="ess-shell">
      {/* Desktop Floating Sidebar */}
      <aside className="ess-sidebar ess-sidebar-desktop" aria-label="Primary Navigation">
        {renderNavContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-[#0e1730]/50 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="ess-mobile-sidebar" aria-label="Mobile Navigation">
            {renderNavContent(true)}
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
          <NotificationBell />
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
