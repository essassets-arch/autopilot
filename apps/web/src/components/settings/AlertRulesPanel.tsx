'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ALERT_METRIC_TYPES,
  ALERT_SEVERITIES,
  PERMISSIONS,
  type AlertMetricType,
  type AlertSeverity,
} from '@ess/shared';
import { Bell, Check, ExternalLink, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthContext';
import { EmptyState, ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';

interface AlertRuleRow {
  id: string;
  ruleKey: string;
  name: string;
  description: string | null;
  metricType: AlertMetricType;
  severity: AlertSeverity;
  gameId: string | null;
  game: { id: string; gameKey: string; displayName: string } | null;
  thresholdNumeric: number;
  lookbackHours: number;
  cooldownMinutes: number;
  isEnabled: boolean;
  isSystem: boolean;
  activeAlertCount: number;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
}

interface NotificationRow {
  id: string;
  ruleName: string | null;
  metricType: string | null;
  game: { id: string; gameKey: string; displayName: string } | null;
  provider: string | null;
  severity: AlertSeverity;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  title: string;
  message: string;
  actionHref: string | null;
  isRead: boolean;
  acknowledgedByEmail: string | null;
  resolvedAt: string | null;
  triggeredAt: string;
}

interface NotificationsPayload {
  unreadCount: number;
  activeCount: number;
  severityCounts: Record<AlertSeverity, number>;
  items: NotificationRow[];
}

const METRIC_LABELS: Record<AlertMetricType, string> = {
  REVENUE_DROP_PCT: 'Portfolio Revenue Drop (%)',
  ZERO_IMPRESSIONS_HOURS: 'Zero Ad Delivery Window (hrs)',
  ADMOB_DISCONNECTED: 'AdMob OAuth Disconnected',
  UNITY_ADS_SYNC_ERROR: 'Unity Ads Sync Error',
  PLAY_SYNC_ERROR: 'Google Play Sync Error',
  SYNC_DELAYED_HOURS: 'Provider Sync Delayed (hrs)',
  GAME_HEARTBEAT_STALE_HOURS: 'Game SDK Heartbeat Stale (hrs)',
  CONFIG_ACK_REJECTION_COUNT: 'Config ACK Rejections (count)',
  CRASH_RATE_PPM: 'Android Vitals Crash Rate (PPM)',
  ANR_RATE_PPM: 'Android Vitals ANR Rate (PPM)',
};

export function AlertRulesPanel() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE);

  const [rules, setRules] = useState<AlertRuleRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationsPayload | null>(null);
  const [games, setGames] = useState<Array<{ id: string; displayName: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED'>('ALL');
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Create rule state
  const [name, setName] = useState('');
  const [metricType, setMetricType] = useState<AlertMetricType>('SYNC_DELAYED_HOURS');
  const [severity, setSeverity] = useState<AlertSeverity>('HIGH');
  const [gameId, setGameId] = useState('');
  const [thresholdNumeric, setThresholdNumeric] = useState('24');
  const [lookbackHours, setLookbackHours] = useState('24');
  const [cooldownMinutes, setCooldownMinutes] = useState('180');
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter !== 'ALL' ? `?status=${statusFilter}&limit=50` : '?limit=50';
      const [rulesRes, notifRes, gamesRes] = await Promise.all([
        apiRequest<{ items: AlertRuleRow[] }>('/api/v1/publisher/alerts/rules'),
        apiRequest<NotificationsPayload>(`/api/v1/publisher/alerts/notifications${qs}`),
        apiRequest<{ items: Array<{ id: string; displayName: string }> }>(
          '/api/v1/publisher/games?page=1&pageSize=100',
        ),
      ]);
      setRules(rulesRes.items);
      setNotifications(notifRes);
      setGames(gamesRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Smart Alerts.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleEvaluateNow() {
    setEvaluating(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{
        evaluatedRules: number;
        openedEvents: number;
        resolvedEvents: number;
      }>('/api/v1/publisher/alerts/evaluate', { method: 'POST' });
      setNotice(
        `Evaluated ${res.evaluatedRules} alert rule(s): opened ${res.openedEvents}, auto-resolved ${res.resolvedEvents}.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Alert evaluation failed.');
    } finally {
      setEvaluating(false);
    }
  }

  async function handleToggleRule(rule: AlertRuleRow) {
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/alerts/rules/${rule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled: !rule.isEnabled }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle alert rule.');
    }
  }

  async function handleDeleteRule(rule: AlertRuleRow) {
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/alerts/rules/${rule.id}`, { method: 'DELETE' });
      setNotice(`Deleted custom alert rule "${rule.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete alert rule.');
    }
  }

  async function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest('/api/v1/publisher/alerts/rules', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          metricType,
          severity,
          gameId: gameId || null,
          thresholdNumeric: Number(thresholdNumeric),
          lookbackHours: Number(lookbackHours),
          cooldownMinutes: Number(cooldownMinutes),
          isEnabled: true,
        }),
      });
      setName('');
      setDrawerOpen(false);
      setNotice('Created custom Smart Alert rule.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create alert rule.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleNotificationAction(id: string, status: 'ACKNOWLEDGED' | 'RESOLVED') {
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/alerts/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update notification.');
    }
  }

  if (loading && !notifications) return <LoadingCards count={3} />;

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <div className="ess-card flex items-center gap-2 bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && <ErrorBlock message={error} onRetry={() => void loadAll()} />}

      {/* Summary & Action Header */}
      <div className="ess-card flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="m-0 text-lg font-bold">Smart Alerts &amp; Notification Inbox</h2>
          <p className="mt-1 mb-0 text-xs text-[var(--muted)]">
            Evaluates live integration health, Play Vitals crashes/ANRs, config ACK rejections, and real revenue shifts without synthetic alarms.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <>
              <button
                type="button"
                disabled={evaluating}
                onClick={() => void handleEvaluateNow()}
                className="ess-btn"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${evaluating ? 'animate-spin' : ''}`} />
                {evaluating ? 'Checking…' : 'Run Alert Check'}
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="ess-btn ess-btn-pri"
              >
                <Plus className="h-3.5 w-3.5" />
                New Alert Rule
              </button>
            </>
          )}
        </div>
      </div>

      {/* Severity Summary Strip */}
      {notifications && (
        <div className="ess-card grid divide-y divide-[var(--line)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          {[
            { label: 'Critical Open', value: notifications.severityCounts.CRITICAL, tone: 'text-[var(--coral)]' },
            { label: 'High Open', value: notifications.severityCounts.HIGH, tone: 'text-[#a76500]' },
            { label: 'Medium Open', value: notifications.severityCounts.MEDIUM, tone: 'text-[var(--blue)]' },
            { label: 'Unread Notifications', value: notifications.unreadCount, tone: '' },
          ].map((tile) => (
            <div key={tile.label} className="p-4">
              <span className="text-xs font-medium text-[var(--muted)]">{tile.label}</span>
              <p className={`disp mt-1 mb-0 text-2xl font-extrabold ${tile.tone}`}>{tile.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Notification Inbox */}
      <div className="ess-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-6 py-4">
          <h3 className="m-0 text-base font-bold">Alert Events ({notifications?.items.length ?? 0})</h3>
          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`ess-tab text-xs ${statusFilter === s ? 'is-active' : ''}`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {!notifications || notifications.items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Bell className="h-6 w-6" />}
              title="No alert events matching filter"
              description="Click Run Alert Check to scan connected integrations, Play Vitals, SDK ACKs, and revenue baselines."
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--line)]">
            {notifications.items.map((ev) => (
              <div key={ev.id} className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 sm:flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={
                        ev.severity === 'CRITICAL'
                          ? 'FAILED'
                          : ev.severity === 'HIGH'
                            ? 'LIMITED_ACCESS'
                            : ev.severity === 'MEDIUM'
                              ? 'PENDING'
                              : 'HEALTHY'
                      }
                      label={ev.severity}
                    />
                    <StatusBadge status={ev.status} label={ev.status} />
                    {ev.provider && <span className="mono text-xs text-[var(--muted)]">{ev.provider}</span>}
                    {ev.game && <span className="text-xs font-bold text-[var(--blue)]">{ev.game.displayName}</span>}
                    <span className="text-xs text-[var(--muted)]">{formatRelativeDate(ev.triggeredAt)}</span>
                  </div>
                  <b className="mt-1.5 block text-sm">{ev.title}</b>
                  <p className="mt-0.5 mb-0 text-xs text-[var(--muted)]">{ev.message}</p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {ev.actionHref && (
                    <Link href={ev.actionHref} className="ess-btn py-1.5 px-3 text-xs">
                      Inspect <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {canManage && ev.status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => void handleNotificationAction(ev.id, 'ACKNOWLEDGED')}
                      className="ess-btn py-1.5 px-3 text-xs"
                    >
                      Acknowledge
                    </button>
                  )}
                  {canManage && ev.status !== 'RESOLVED' && (
                    <button
                      type="button"
                      onClick={() => void handleNotificationAction(ev.id, 'RESOLVED')}
                      className="ess-btn py-1.5 px-3 text-xs text-[var(--mint)]"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Alert Rules */}
      <div className="ess-card overflow-hidden">
        <div className="px-6 pt-5 pb-3">
          <h3 className="m-0 text-base font-bold">Configured Alert Rules ({rules.length})</h3>
          <p className="mt-0.5 mb-0 text-xs text-[var(--muted)]">
            System rules are seeded cleanly and can be toggled on/off; custom rules can also be deleted.
          </p>
        </div>
        <div className="ess-table-wrap">
          <table className="ess-table ess-table-compact">
            <thead>
              <tr>
                <th>Rule &amp; Scope</th>
                <th>Severity</th>
                <th>Threshold / Window</th>
                <th>Open / Last Check</th>
                <th>Control</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b className="block text-sm">{r.name}</b>
                    <span className="text-xs text-[var(--muted)]">
                      {METRIC_LABELS[r.metricType]} · {r.game ? r.game.displayName : 'All Games'}
                    </span>
                  </td>
                  <td>
                    <StatusBadge
                      status={r.severity === 'CRITICAL' ? 'FAILED' : r.severity === 'HIGH' ? 'LIMITED_ACCESS' : 'PENDING'}
                      label={r.severity}
                    />
                  </td>
                  <td className="text-xs">
                    <span className="mono font-bold">{r.thresholdNumeric}</span>
                    <span className="block text-[var(--muted)]">
                      Lookback {r.lookbackHours}h · Cooldown {r.cooldownMinutes}m
                    </span>
                  </td>
                  <td className="text-xs">
                    <span className="font-bold">{r.activeAlertCount} open</span>
                    <span className="block text-[var(--muted)]">
                      {formatRelativeDate(r.lastEvaluatedAt)}
                    </span>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => void handleToggleRule(r)}
                          className="ess-btn py-1 px-2.5 text-xs"
                        >
                          {r.isEnabled ? 'Disable' : 'Enable'}
                        </button>
                      )}
                      {canManage && !r.isSystem && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteRule(r)}
                          aria-label={`Delete ${r.name}`}
                          className="ess-btn ess-btn-danger py-1 px-2.5 text-xs"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Custom Alert Rule Modal */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="ess-card w-full max-w-lg p-6">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <h3 className="m-0 text-lg font-bold">New Smart Alert Rule</h3>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close modal"
                className="rounded-full p-1 hover:bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateRule(e)} className="mt-4 space-y-3 text-sm">
              <div>
                <label htmlFor="alert-rule-name" className="mb-1 block text-xs font-bold">
                  Rule Name
                </label>
                <input
                  id="alert-rule-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Flipora Crash Rate Guard"
                  className="ess-field-input"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="alert-rule-metric" className="mb-1 block text-xs font-bold">
                    Metric Condition
                  </label>
                  <select
                    id="alert-rule-metric"
                    value={metricType}
                    onChange={(e) => setMetricType(e.target.value as AlertMetricType)}
                    className="ess-field-select"
                  >
                    {ALERT_METRIC_TYPES.map((m) => (
                      <option key={m} value={m}>
                        {METRIC_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="alert-rule-severity" className="mb-1 block text-xs font-bold">
                    Severity
                  </label>
                  <select
                    id="alert-rule-severity"
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
                    className="ess-field-select"
                  >
                    {ALERT_SEVERITIES.map((sev) => (
                      <option key={sev} value={sev}>
                        {sev}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="alert-rule-game" className="mb-1 block text-xs font-bold">
                  Target Game (Optional)
                </label>
                <select
                  id="alert-rule-game"
                  value={gameId}
                  onChange={(e) => setGameId(e.target.value)}
                  className="ess-field-select"
                >
                  <option value="">All Registered Games (Portfolio)</option>
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="alert-rule-threshold" className="mb-1 block text-xs font-bold">
                    Threshold
                  </label>
                  <input
                    id="alert-rule-threshold"
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={thresholdNumeric}
                    onChange={(e) => setThresholdNumeric(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="alert-rule-lookback" className="mb-1 block text-xs font-bold">
                    Lookback (h)
                  </label>
                  <input
                    id="alert-rule-lookback"
                    type="number"
                    min={1}
                    max={720}
                    required
                    value={lookbackHours}
                    onChange={(e) => setLookbackHours(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="alert-rule-cooldown" className="mb-1 block text-xs font-bold">
                    Cooldown (m)
                  </label>
                  <input
                    id="alert-rule-cooldown"
                    type="number"
                    min={5}
                    max={43200}
                    required
                    value={cooldownMinutes}
                    onChange={(e) => setCooldownMinutes(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setDrawerOpen(false)} className="ess-btn">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="ess-btn ess-btn-pri">
                  {submitting ? 'Saving…' : 'Create Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
