'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  LoadingRows,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { AlertRulesPanel } from '@/components/settings/AlertRulesPanel';
import {
  SecurityMfaPanel,
  type GovernanceSummaryDto,
} from '@/components/settings/SecurityMfaPanel';
import { SyncReliabilityPanel } from '@/components/settings/SyncReliabilityPanel';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type { ApprovalRequestDto, PaginatedResponse } from '@/lib/publisher-types';

type SettingsTab = 'roles' | 'approvals' | 'audit' | 'health' | 'alerts' | 'security';

interface RoleDto {
  id: string;
  key: string;
  name: string;
  description: string;
  assignedUsersCount: number;
  permissions: Array<{ key: string; module: string; description: string }>;
}

interface AuditItemDto {
  id: string;
  actorEmail: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  status: string;
  createdAt: string;
}

interface HealthPayload {
  dependencies: {
    postgres: { healthy: boolean; latencyMs: number | null };
    redis: { healthy: boolean; latencyMs: number | null };
  };
  googleConnections: Array<{ id: string }>;
  unityConnections?: Array<{ id: string }>;
}

function SettingsContent() {
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get('tab') as SettingsTab | null) ?? 'roles';
  const [tab, setTab] = useState<SettingsTab>(
    ['roles', 'approvals', 'audit', 'health', 'alerts', 'security'].includes(initialTab)
      ? initialTab
      : 'roles',
  );

  useEffect(() => {
    const param = searchParams.get('tab') as SettingsTab | null;
    if (
      param &&
      ['roles', 'approvals', 'audit', 'health', 'alerts', 'security'].includes(param)
    ) {
      setTab(param);
    }
  }, [searchParams]);

  const { session, hasPermission } = useAuth();
  const canRoles = hasPermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE);
  const canReadApprovals =
    hasPermission(PERMISSIONS.PUBLISHER_APPROVALS_MANAGE) ||
    hasPermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ);
  const canManageApprovals = hasPermission(PERMISSIONS.PUBLISHER_APPROVALS_MANAGE);
  const canAudit = hasPermission(PERMISSIONS.PUBLISHER_AUDIT_READ);
  const canHealth = hasPermission(PERMISSIONS.PUBLISHER_READ);
  const canAlerts = hasPermission(PERMISSIONS.PUBLISHER_ALERTS_READ);

  const [roles, setRoles] = useState<RoleDto[]>([]);
  const [approvals, setApprovals] = useState<
    (PaginatedResponse<ApprovalRequestDto> & { governance?: GovernanceSummaryDto }) | null
  >(null);
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<string>('PENDING');
  const [approvalPage, setApprovalPage] = useState(1);
  const [reviewTarget, setReviewTarget] = useState<{
    item: ApprovalRequestDto;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const [audit, setAudit] = useState<PaginatedResponse<AuditItemDto> | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [actionFilter, setActionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadActiveTab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'roles' && canRoles) {
        const res = await apiRequest<{ items: RoleDto[] }>('/api/v1/publisher/roles');
        setRoles(res.items);
      } else if (tab === 'approvals' && canReadApprovals) {
        const params = new URLSearchParams({ page: String(approvalPage), pageSize: '20' });
        if (approvalStatusFilter) params.set('status', approvalStatusFilter);
        const res = await apiRequest<
          PaginatedResponse<ApprovalRequestDto> & { governance?: GovernanceSummaryDto }
        >(`/api/v1/publisher/approvals?${params.toString()}`);
        setApprovals(res);
      } else if (tab === 'audit' && canAudit) {
        const params = new URLSearchParams({ page: String(page), pageSize: '25' });
        if (actionFilter.trim()) params.set('action', actionFilter.trim());
        if (statusFilter) params.set('status', statusFilter);
        const res = await apiRequest<PaginatedResponse<AuditItemDto>>(
          `/api/v1/publisher/audit?${params.toString()}`,
        );
        setAudit(res);
      } else if (tab === 'health' && canHealth) {
        const res = await apiRequest<HealthPayload>('/api/v1/publisher/health');
        setHealth(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings data');
    } finally {
      setLoading(false);
    }
  }, [
    tab,
    canRoles,
    canReadApprovals,
    approvalPage,
    approvalStatusFilter,
    canAudit,
    canHealth,
    page,
    actionFilter,
    statusFilter,
  ]);

  useEffect(() => {
    void loadActiveTab();
  }, [loadActiveTab]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReviewTarget(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setReviewing(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/approvals/${reviewTarget.item.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: reviewTarget.decision,
          reviewNotes: reviewNotes.trim(),
        }),
      });
      setReviewTarget(null);
      setReviewNotes('');
      await loadActiveTab();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit approval review');
      setReviewTarget(null);
    } finally {
      setReviewing(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="px-2 pt-1">
        <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
          ESS Super Admin Settings
        </h1>
        <p className="mt-0.5 text-[var(--muted)]">
          Shared RBAC roles, configuration approval queue, immutable audit trail, and infrastructure health dependencies.
        </p>
      </div>

      <div className="ess-tabs self-start" role="tablist" aria-label="Settings sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'roles'}
          onClick={() => setTab('roles')}
          className={`ess-tab ${tab === 'roles' ? 'is-active' : ''}`}
        >
          Roles & Permissions
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'approvals'}
          onClick={() => setTab('approvals')}
          className={`ess-tab ${tab === 'approvals' ? 'is-active' : ''}`}
        >
          Approvals
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'audit'}
          onClick={() => setTab('audit')}
          className={`ess-tab ${tab === 'audit' ? 'is-active' : ''}`}
        >
          Audit Logs
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'health'}
          onClick={() => setTab('health')}
          className={`ess-tab ${tab === 'health' ? 'is-active' : ''}`}
        >
          System Health
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'alerts'}
          onClick={() => setTab('alerts')}
          className={`ess-tab ${tab === 'alerts' ? 'is-active' : ''}`}
        >
          Smart Alerts
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'security'}
          onClick={() => setTab('security')}
          className={`ess-tab ${tab === 'security' ? 'is-active' : ''}`}
        >
          Security & MFA
        </button>
      </div>

      {loading && tab !== 'alerts' && tab !== 'security' ? (
        tab === 'health' ? <LoadingCards count={3} /> : <LoadingRows rows={5} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadActiveTab()} />
      ) : tab === 'roles' ? (
        !canRoles ? (
          <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ROLES_MANAGE} />
        ) : (
          <div className="space-y-4">
            {roles.map((role) => (
              <div key={role.id} className="ess-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="m-0 text-lg font-bold">
                      {role.name}{' '}
                      <span className="ess-pill ess-pill-blue ml-2 font-mono">{role.key}</span>
                    </h2>
                    <p className="mt-1 text-sm text-[var(--muted)]">{role.description}</p>
                  </div>
                  <span className="ess-pill">
                    {role.assignedUsersCount} user(s) · {role.permissions.length} permission(s)
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {role.permissions.map((perm) => (
                    <span
                      key={perm.key}
                      title={perm.description}
                      className="mono rounded-xl bg-[var(--soft)] px-2.5 py-1 text-[11px] text-[var(--ink)]"
                    >
                      {perm.key}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === 'approvals' ? (
        !canReadApprovals ? (
          <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_APPROVALS_MANAGE} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <select
                id="settings-approvals-status"
                name="approvalStatus"
                aria-label="Filter approval requests by status"
                value={approvalStatusFilter}
                onChange={(e) => {
                  setApprovalPage(1);
                  setApprovalStatusFilter(e.target.value);
                }}
                className="ess-select"
              >
                <option value="">All statuses</option>
                <option value="PENDING">Pending review</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
              </select>

              {approvals?.governance && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                  <span>
                    Dual-Operator Rule: <b>{approvals.governance.dualOperatorMode}</b>
                  </span>
                  <StatusBadge
                    status={approvals.governance.dualOperatorEnforcedNow ? 'ENFORCED' : 'SINGLE_ADMIN_OK'}
                    label={
                      approvals.governance.dualOperatorEnforcedNow
                        ? 'Self-Approval Blocked'
                        : 'Single-Admin Review Active'
                    }
                  />
                </div>
              )}
            </div>

            {!approvals || approvals.items.length === 0 ? (
              <div className="ess-card p-6">
                <EmptyState
                  title="No matching approval requests"
                  description="Submit a draft remote configuration inside Game Details to queue changes for administrator review."
                />
              </div>
            ) : (
              <div className="ess-card overflow-hidden">
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Target</th>
                        <th>Requester</th>
                        <th>Reason</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {approvals.items.map((item) => (
                        <tr key={item.id}>
                          <td>
                            {item.targetConfig ? (
                              <Link
                                href={`/super-admin/publisher/games/${item.targetConfig.gameId}?tab=configuration`}
                                className="font-bold text-[var(--blue)] hover:underline"
                              >
                                {item.targetConfig.displayName} (v{item.targetConfig.versionNumber})
                              </Link>
                            ) : item.targetPlayRelease ? (
                              <Link
                                href="/super-admin/publisher/google-play"
                                className="font-bold text-[var(--blue)] hover:underline"
                              >
                                {item.targetPlayRelease.displayName} ({item.targetPlayRelease.track}{' '}
                                v{item.targetPlayRelease.versionName ?? '?'})
                              </Link>
                            ) : (
                              <span className="mono">{item.entityType}</span>
                            )}
                            <span className="block text-xs text-[var(--muted)]">{item.action}</span>
                          </td>
                          <td className="text-xs">{item.requestedByEmail}</td>
                          <td className="max-w-[260px] text-xs">
                            <span className="block">{item.reason ?? '—'}</span>
                            {item.reviewNotes && (
                              <span className="mt-1 block text-[var(--muted)]">
                                Review: {item.reviewNotes}
                              </span>
                            )}
                          </td>
                          <td>
                            <StatusBadge status={item.status} />
                          </td>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(item.createdAt)}
                          </td>
                          <td>
                            {canManageApprovals && item.status === 'PENDING' ? (
                              <div className="flex flex-wrap gap-1.5">
                                {approvals.governance?.dualOperatorEnforcedNow &&
                                item.requestedByUserId &&
                                item.requestedByUserId === session?.user.id ? (
                                  <span
                                    title="Dual-operator rule blocks approving your own request; ask a second approver or use Reject to withdraw."
                                    className="ess-pill ess-pill-warn"
                                  >
                                    Needs 2nd Approver
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReviewNotes('');
                                      setReviewTarget({ item, decision: 'APPROVED' });
                                    }}
                                    className="ess-btn pri py-1 text-xs"
                                  >
                                    Approve
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewNotes('');
                                    setReviewTarget({ item, decision: 'REJECTED' });
                                  }}
                                  className="ess-btn py-1 text-xs text-[var(--coral)]"
                                >
                                  Reject
                                </button>
                              </div>
                            ) : item.reviewedByEmail ? (
                              <span className="text-xs text-[var(--muted)]">
                                By {item.reviewedByEmail}
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3.5 text-sm text-[var(--muted)]">
                  <span>
                    Page {approvals.pagination.page} of {approvals.pagination.totalPages} (
                    {approvals.pagination.total} total)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={approvalPage <= 1}
                      onClick={() => setApprovalPage((p) => Math.max(1, p - 1))}
                      className="ess-btn"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={approvalPage >= approvals.pagination.totalPages}
                      onClick={() => setApprovalPage((p) => p + 1)}
                      className="ess-btn"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )
      ) : tab === 'audit' ? (
        !canAudit ? (
          <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_AUDIT_READ} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2.5">
              <input
                id="settings-audit-action"
                name="action"
                type="search"
                value={actionFilter}
                onChange={(e) => {
                  setPage(1);
                  setActionFilter(e.target.value);
                }}
                placeholder="Filter by action (e.g. AUTH_LOGIN, CORE_GAME)…"
                aria-label="Filter by audit action"
                className="ess-input min-w-[240px] flex-1"
              />
              <select
                id="settings-audit-status"
                name="status"
                aria-label="Filter by audit status"
                value={statusFilter}
                onChange={(e) => {
                  setPage(1);
                  setStatusFilter(e.target.value);
                }}
                className="ess-select"
              >
                <option value="">All statuses</option>
                <option value="SUCCESS">SUCCESS</option>
                <option value="DENIED">DENIED</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>

            {!audit || audit.items.length === 0 ? (
              <div className="ess-card p-6">
                <EmptyState
                  title="No matching audit events"
                  description="Try clearing your action or status filters."
                />
              </div>
            ) : (
              <div className="ess-card overflow-hidden">
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Actor</th>
                        <th>Action</th>
                        <th>Resource</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audit.items.map((item) => (
                        <tr key={item.id}>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(item.createdAt)}
                          </td>
                          <td className="text-xs">{item.actorEmail ?? 'system'}</td>
                          <td className="mono font-bold">{item.action}</td>
                          <td className="mono text-[var(--muted)]">
                            {item.resourceType}
                            {item.resourceId ? `:${item.resourceId.slice(0, 8)}` : ''}
                          </td>
                          <td>
                            <StatusBadge status={item.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3.5 text-sm text-[var(--muted)]">
                  <span>
                    Page {audit.pagination.page} of {audit.pagination.totalPages} (
                    {audit.pagination.total} events)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="ess-btn"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= audit.pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="ess-btn"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )
      ) : tab === 'alerts' ? (
        !canAlerts ? (
          <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ALERTS_READ} />
        ) : (
          <AlertRulesPanel />
        )
      ) : tab === 'security' ? (
        <SecurityMfaPanel />
      ) : !canHealth ? (
        <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_READ} />
      ) : health ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="ess-card p-6">
              <div className="text-sm font-medium text-[var(--muted)]">Primary Database</div>
              <div className="disp my-2 text-3xl font-extrabold">
                {health.dependencies.postgres.latencyMs !== null
                  ? `${health.dependencies.postgres.latencyMs} ms`
                  : 'Unavailable'}
              </div>
              <StatusBadge status={health.dependencies.postgres.healthy ? 'HEALTHY' : 'ERROR'} />
            </div>
            <div className="ess-card p-6">
              <div className="text-sm font-medium text-[var(--muted)]">Cache &amp; Rate-Limit Store</div>
              <div className="disp my-2 text-3xl font-extrabold">
                {health.dependencies.redis.latencyMs !== null
                  ? `${health.dependencies.redis.latencyMs} ms`
                  : 'Unavailable'}
              </div>
              <StatusBadge
                status={health.dependencies.redis.healthy ? 'HEALTHY' : 'DISCONNECTED'}
              />
            </div>
            <div className="ess-card p-6">
              <div className="text-sm font-medium text-[var(--muted)]">Connected Cloud Orgs</div>
              <div className="disp my-2 text-3xl font-extrabold">
                {health.googleConnections.length + (health.unityConnections?.length ?? 0)}
              </div>
              <StatusBadge
                status={
                  health.googleConnections.length + (health.unityConnections?.length ?? 0) > 0
                    ? 'CONNECTED'
                    : 'NOT_CONFIGURED'
                }
                label={
                  health.googleConnections.length + (health.unityConnections?.length ?? 0) > 0
                    ? `${health.googleConnections.length} Google · ${health.unityConnections?.length ?? 0} Unity`
                    : 'None connected'
                }
              />
            </div>
          </div>

          <SyncReliabilityPanel />
        </div>
      ) : null}

      {reviewTarget && (
        <>
          <div className="ess-scrim is-open" onClick={() => setReviewTarget(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="approval-review-title"
            className="ess-modal is-open"
          >
            <form onSubmit={(e) => void handleSubmitReview(e)}>
              <h3 id="approval-review-title" className="m-0 text-xl font-extrabold">
                {reviewTarget.decision === 'APPROVED' ? 'Approve Request' : 'Reject Request'}
              </h3>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {reviewTarget.item.targetConfig
                  ? `${reviewTarget.item.targetConfig.displayName} v${reviewTarget.item.targetConfig.versionNumber}`
                  : reviewTarget.item.action}
              </p>
              <div className="mt-4">
                <label htmlFor="approval-review-notes" className="mb-1 block text-xs font-bold">
                  Review Notes *
                </label>
                <textarea
                  id="approval-review-notes"
                  name="reviewNotes"
                  required
                  minLength={3}
                  rows={3}
                  placeholder="Enter review notes"
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="ess-field-input"
                />
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => setReviewTarget(null)}
                  className="ess-btn"
                >
                  Cancel
                </button>
                <button type="submit" disabled={reviewing} className="ess-btn pri">
                  {reviewing ? 'Submitting…' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<LoadingRows rows={5} />}>
      <SettingsContent />
    </Suspense>
  );
}
