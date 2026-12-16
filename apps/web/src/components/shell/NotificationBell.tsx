'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, Check, CheckCheck, ExternalLink, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';

interface NotificationItem {
  id: string;
  ruleName: string | null;
  metricType: string | null;
  game: { id: string; gameKey: string; displayName: string } | null;
  provider: string | null;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO';
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  title: string;
  message: string;
  actionHref: string | null;
  isRead: boolean;
  triggeredAt: string;
}

interface NotificationsPayload {
  unreadCount: number;
  activeCount: number;
  severityCounts: { CRITICAL: number; HIGH: number; MEDIUM: number; INFO: number };
  items: NotificationItem[];
}

export function NotificationBell() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_ALERTS_READ);
  const canManage = hasPermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE);

  const [open, setOpen] = useState(false);
  const [data, setData] = useState<NotificationsPayload | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    if (!canRead) return;
    try {
      const res = await apiRequest<NotificationsPayload>(
        '/api/v1/publisher/alerts/notifications?limit=15',
      );
      setData(res);
      setErrorMsg(null);
    } catch {
      // Non-fatal in top bar polling; shown when panel opened
    }
  }, [canRead]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!canRead) return null;

  async function handleEvaluate() {
    setEvaluating(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/v1/publisher/alerts/evaluate', { method: 'POST' });
      await loadNotifications();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to evaluate alerts.');
    } finally {
      setEvaluating(false);
    }
  }

  async function handleMarkAllRead() {
    setBusyId('all');
    try {
      await apiRequest('/api/v1/publisher/alerts/notifications/read-all', { method: 'POST' });
      await loadNotifications();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to mark alerts read.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateEvent(id: string, body: { status?: 'ACKNOWLEDGED' | 'RESOLVED'; isRead?: boolean }) {
    setBusyId(id);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/publisher/alerts/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      await loadNotifications();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  const unread = data?.unreadCount ?? 0;
  const activeCount = data?.activeCount ?? 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadNotifications();
        }}
        aria-label={`Notifications (${unread} unread, ${activeCount} open alerts)`}
        aria-expanded={open}
        className="ess-btn relative"
      >
        <Bell className="h-4 w-4" />
        <span className="hidden md:inline">Alerts</span>
        {(unread > 0 || activeCount > 0) && (
          <span
            className={`inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold text-white ${
              (data?.severityCounts.CRITICAL ?? 0) > 0
                ? 'bg-[var(--coral)]'
                : 'bg-[var(--blue)]'
            }`}
          >
            {unread > 0 ? unread : activeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Publisher Alerts & Notifications"
          className="fixed right-3 top-16 z-40 w-[min(430px,calc(100vw-24px))] rounded-3xl border border-[var(--line)] bg-[var(--surface)] shadow-xl sm:absolute sm:right-0 sm:top-12"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
            <div>
              <b className="block text-sm">Publisher Alerts</b>
              <span className="text-[11px] text-[var(--muted)]">
                {activeCount} active · {unread} unread
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {canManage && (
                <button
                  type="button"
                  disabled={evaluating}
                  onClick={() => void handleEvaluate()}
                  className="ess-btn py-1 px-2.5 text-[11px]"
                >
                  <RefreshCw className={`h-3 w-3 ${evaluating ? 'animate-spin' : ''}`} />
                  Check
                </button>
              )}
              {unread > 0 && (
                <button
                  type="button"
                  disabled={busyId === 'all'}
                  onClick={() => void handleMarkAllRead()}
                  className="ess-btn py-1 px-2.5 text-[11px]"
                >
                  <CheckCheck className="h-3 w-3" />
                  Read all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="rounded-full p-1 text-[var(--muted)] hover:bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="bg-[var(--coral-s)] px-4 py-2 text-xs font-bold text-[var(--coral)]">
              {errorMsg}
            </div>
          )}

          <div className="max-h-[400px] divide-y divide-[var(--line)] overflow-y-auto">
            {!data || data.items.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--muted)]">
                <ShieldAlert className="mx-auto mb-2 h-6 w-6 opacity-50" />
                <p className="m-0 font-bold text-[var(--ink)]">No alert events yet</p>
                <p className="mt-1 mb-0">
                  Run a check or configure rules in Settings to monitor syncs, Play Vitals, SDK ACKs, and revenue.
                </p>
              </div>
            ) : (
              data.items.map((item) => (
                <div
                  key={item.id}
                  className={`p-3.5 text-xs ${!item.isRead ? 'bg-[var(--soft)]' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        status={
                          item.severity === 'CRITICAL'
                            ? 'FAILED'
                            : item.severity === 'HIGH'
                              ? 'LIMITED_ACCESS'
                              : item.severity === 'MEDIUM'
                                ? 'PENDING'
                                : 'HEALTHY'
                        }
                        label={item.severity}
                      />
                      <StatusBadge status={item.status} label={item.status} />
                      {item.provider && (
                        <span className="mono text-[10px] text-[var(--muted)]">
                          {item.provider}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-[var(--muted)]">
                      {formatRelativeDate(item.triggeredAt)}
                    </span>
                  </div>

                  <b className="mt-1.5 block text-[13px] text-[var(--ink)]">{item.title}</b>
                  <p className="mt-0.5 mb-2 leading-relaxed text-[var(--muted)]">
                    {item.message}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.actionHref && (
                      <Link
                        href={item.actionHref}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--blue-s)] px-2.5 py-1 text-[11px] font-bold text-[var(--blue)]"
                      >
                        Inspect
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    )}
                    {canManage && item.status === 'ACTIVE' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleUpdateEvent(item.id, { status: 'ACKNOWLEDGED' })}
                        className="rounded-full bg-[var(--soft)] px-2.5 py-1 text-[11px] font-bold hover:bg-[var(--line)]"
                      >
                        Acknowledge
                      </button>
                    )}
                    {canManage && item.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleUpdateEvent(item.id, { status: 'RESOLVED' })}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--mint-s)] px-2.5 py-1 text-[11px] font-bold text-[var(--mint)]"
                      >
                        <Check className="h-3 w-3" />
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--line)] px-4 py-2.5 text-xs">
            <Link
              href="/super-admin/settings?tab=alerts"
              onClick={() => setOpen(false)}
              className="font-bold text-[var(--blue)]"
            >
              Manage Alert Rules &amp; Inbox →
            </Link>
            <span className="text-[11px] text-[var(--muted)]">Live DB rules</span>
          </div>
        </div>
      )}
    </div>
  );
}
