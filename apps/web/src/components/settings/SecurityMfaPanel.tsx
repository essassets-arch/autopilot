'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { DUAL_OPERATOR_MODES, PERMISSIONS, type DualOperatorMode } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';

interface MfaStatusDto {
  mfaEnabled: boolean;
  mfaEnrolledAt: string | null;
  backupCodesRemaining: number;
  policyRequireAdminMfa: boolean;
  dualOperatorMode: DualOperatorMode;
}

interface MfaSetupDto {
  setupToken: string;
  secretBase32: string;
  issuer: string;
  accountEmail: string;
  otpAuthUri: string;
}

export interface GovernanceSummaryDto {
  dualOperatorMode: DualOperatorMode;
  requireAdminMfa: boolean;
  activeApproverCount: number;
  mfaEnrolledApproverCount: number;
  dualOperatorEnforcedNow: boolean;
  updatedAt: string | null;
  updatedByEmail: string | null;
}

export function SecurityMfaPanel() {
  const { hasPermission, refreshSession } = useAuth();
  const canManageRoles = hasPermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE);

  const [mfaStatus, setMfaStatus] = useState<MfaStatusDto | null>(null);
  const [governance, setGovernance] = useState<GovernanceSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [setupData, setSetupData] = useState<MfaSetupDto | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [busy, setBusy] = useState(false);

  const [policyMode, setPolicyMode] = useState<DualOperatorMode>('AUTO_WHEN_MULTI_ADMIN');
  const [requireMfa, setRequireMfa] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadSecurityState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mfa, gov] = await Promise.all([
        apiRequest<MfaStatusDto>('/api/v1/auth/mfa/status'),
        apiRequest<GovernanceSummaryDto>('/api/v1/publisher/governance'),
      ]);
      setMfaStatus(mfa);
      setGovernance(gov);
      setPolicyMode(gov.dualOperatorMode);
      setRequireMfa(gov.requireAdminMfa);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load account security settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSecurityState();
  }, [loadSecurityState]);

  const handleBeginSetup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setRecoveryCodes(null);
    try {
      const res = await apiRequest<MfaSetupDto>('/api/v1/auth/mfa/setup', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSetupData(res);
      setVerifyCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start authenticator setup');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupData || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{
        mfaEnabled: boolean;
        recoveryCodes: string[];
      }>('/api/v1/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({
          setupToken: setupData.setupToken,
          code: verifyCode.trim(),
        }),
      });
      setSetupData(null);
      setVerifyCode('');
      setRecoveryCodes(res.recoveryCodes);
      setNotice('Two-step authenticator verification is now enabled for your account.');
      await Promise.all([loadSecurityState(), refreshSession()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authenticator verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({
          password: disablePassword,
          code: disableCode.trim(),
        }),
      });
      setDisablePassword('');
      setDisableCode('');
      setRecoveryCodes(null);
      setNotice('Two-step verification disabled for your account.');
      await Promise.all([loadSecurityState(), refreshSession()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to turn off two-step verification');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGovernance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRoles || savingPolicy) return;
    setSavingPolicy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiRequest<GovernanceSummaryDto>('/api/v1/publisher/governance', {
        method: 'PUT',
        body: JSON.stringify({
          dualOperatorMode: policyMode,
          requireAdminMfa: requireMfa,
        }),
      });
      setGovernance(updated);
      setNotice('Governance and dual-operator approval rules updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save governance rules');
    } finally {
      setSavingPolicy(false);
    }
  };

  if (loading && !mfaStatus) {
    return <LoadingCards count={2} />;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {notice && (
        <div className="rounded-2xl bg-[var(--mint-s)] px-4 py-3 text-sm font-medium text-[var(--mint)] lg:col-span-2">
          {notice}
        </div>
      )}
      {error && (
        <div className="lg:col-span-2">
          <ErrorBlock message={error} onRetry={() => void loadSecurityState()} />
        </div>
      )}

      {/* Personal TOTP Authenticator Card */}
      <div className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-[var(--blue)]" />
            <div>
              <h2 className="m-0 text-lg font-bold">Authenticator App (2-Step Sign-In)</h2>
              <p className="m-0 text-xs text-[var(--muted)]">
                Optional 6-digit verification code from Google Authenticator, 1Password, or Authy.
              </p>
            </div>
          </div>
          <StatusBadge status={mfaStatus?.mfaEnabled ? 'ENABLED' : 'OPTIONAL'} />
        </div>

        {mfaStatus?.policyRequireAdminMfa && !mfaStatus.mfaEnabled && (
          <div className="mt-3 rounded-xl bg-[var(--sun-s)] px-3.5 py-2.5 text-xs font-medium text-[#8a5200]">
            Organization policy recommends enrolling an authenticator app for your account.
          </div>
        )}

        {recoveryCodes && (
          <div className="mt-4 rounded-2xl border-2 border-[var(--sun)] bg-[var(--sun-s)] p-4">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm text-[#6b3e00]">
                Save Your One-Time Recovery Codes (Shown Once)
              </strong>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(recoveryCodes.join('\n'));
                  setNotice('Recovery codes copied to clipboard.');
                }}
                className="ess-btn py-1 text-xs"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy All
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              {recoveryCodes.map((rc) => (
                <div key={rc} className="mono rounded-lg bg-white/80 px-2.5 py-1 text-center font-bold text-[#0e1730]">
                  {rc}
                </div>
              ))}
            </div>
          </div>
        )}

        {!mfaStatus?.mfaEnabled ? (
          setupData ? (
            <form onSubmit={(e) => void handleConfirmEnable(e)} className="mt-4 space-y-4">
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <p className="m-0 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                  Step 1 · Add Account Key to Authenticator App
                </p>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Open your authenticator app, choose <b>Enter a setup key</b> (Time-based), and enter the secret key below:
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface)] px-3 py-2">
                  <code className="mono flex-1 break-all font-bold text-[var(--ink)]">
                    {setupData.secretBase32}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(setupData.secretBase32);
                      setCopiedKey(true);
                      setTimeout(() => setCopiedKey(false), 1800);
                    }}
                    className="ess-btn py-1 text-xs"
                  >
                    {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey ? 'Copied' : 'Copy Key'}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <a href={setupData.otpAuthUri} className="font-bold text-[var(--blue)] hover:underline">
                    Open in local authenticator app
                  </a>
                </div>
              </div>

              <div>
                <label htmlFor="mfa-verify-code" className="mb-1 block text-xs font-bold">
                  Step 2 · Enter 6-Digit Verification Code *
                </label>
                <input
                  id="mfa-verify-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  className="ess-field-input mono"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className="ess-btn ess-btn-pri">
                  {busy ? 'Verifying...' : 'Enable 2-Step Verification'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSetupData(null)}
                  className="ess-btn"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-5">
              <p className="text-sm text-[var(--muted)]">
                Your administrator account signs in with password only. Turn on an authenticator app to require a 6-digit verification code on sign-in.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBeginSetup()}
                className="ess-btn ess-btn-pri mt-2"
              >
                <ShieldCheck className="h-4 w-4" />
                Set Up Authenticator App
              </button>
            </div>
          )
        ) : (
          <form onSubmit={(e) => void handleDisableMfa(e)} className="mt-4 space-y-3 border-t border-[var(--line)] pt-4">
            <div className="text-xs text-[var(--muted)]">
              Enrolled: <b>{mfaStatus.mfaEnrolledAt ? formatRelativeDate(mfaStatus.mfaEnrolledAt) : 'Active'}</b> ·
              Unused recovery codes remaining: <b>{mfaStatus.backupCodesRemaining}</b>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="mfa-disable-pw" className="mb-1 block text-xs font-bold">
                  Confirm Password *
                </label>
                <input
                  id="mfa-disable-pw"
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Current password"
                  className="ess-field-input"
                />
              </div>
              <div>
                <label htmlFor="mfa-disable-code" className="mb-1 block text-xs font-bold">
                  6-Digit Code or Recovery Code *
                </label>
                <input
                  id="mfa-disable-code"
                  type="text"
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  placeholder="123456 or XXXX-XXXX"
                  className="ess-field-input mono"
                />
              </div>
            </div>

            <button type="submit" disabled={busy} className="ess-btn text-xs text-[var(--coral)]">
              {busy ? 'Turning off...' : 'Turn Off 2-Step Verification'}
            </button>
          </form>
        )}
      </div>

      {/* Dual-Operator Approval Governance Card */}
      <div className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-[var(--blue)]" />
            <div>
              <h2 className="m-0 text-lg font-bold">Dual-Operator Approval Governance</h2>
              <p className="m-0 text-xs text-[var(--muted)]">
                Controls whether administrators can approve their own configuration or Play release requests.
              </p>
            </div>
          </div>
          <StatusBadge status={governance?.dualOperatorEnforcedNow ? 'ENFORCED' : 'SINGLE_ADMIN_OK'} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-[var(--soft)] p-4 text-xs">
          <div>
            <div className="text-[var(--muted)]">Active Approver Accounts</div>
            <div className="disp mt-0.5 text-xl font-extrabold">
              {governance?.activeApproverCount ?? 0}
            </div>
          </div>
          <div>
            <div className="text-[var(--muted)]">Approvers with 2-Step Enabled</div>
            <div className="disp mt-0.5 text-xl font-extrabold">
              {governance?.mfaEnrolledApproverCount ?? 0} / {governance?.activeApproverCount ?? 0}
            </div>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveGovernance(e)} className="mt-4 space-y-4">
          <div>
            <label htmlFor="gov-dual-mode" className="mb-1 block text-xs font-bold">
              Dual-Operator Self-Approval Rule
            </label>
            <select
              id="gov-dual-mode"
              disabled={!canManageRoles}
              value={policyMode}
              onChange={(e) => setPolicyMode(e.target.value as DualOperatorMode)}
              className="ess-field-input"
            >
              {DUAL_OPERATOR_MODES.map((m) => (
                <option key={m} value={m}>
                  {m === 'AUTO_WHEN_MULTI_ADMIN'
                    ? 'Auto-Enforce when >= 2 active approvers exist (Recommended)'
                    : m === 'ALWAYS_ENFORCE'
                      ? 'Always Block Self-Approval (Strict 4-Eyes)'
                      : 'Disabled (Single-Operator Allowed)'}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl bg-[var(--soft)] px-3.5 py-2.5 text-xs">
            <input
              type="checkbox"
              disabled={!canManageRoles}
              checked={requireMfa}
              onChange={(e) => setRequireMfa(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <b>Require / Recommend 2-Step Authenticator Verification for Administrators</b>
              <span className="mt-0.5 block text-[var(--muted)]">
                Flags accounts without authenticator verification in security status.
              </span>
            </span>
          </label>

          {governance?.updatedAt && (
            <p className="m-0 text-xs text-[var(--muted)]">
              Last updated {formatRelativeDate(governance.updatedAt)}
              {governance.updatedByEmail ? ` by ${governance.updatedByEmail}` : ''}.
            </p>
          )}

          {canManageRoles && (
            <button type="submit" disabled={savingPolicy} className="ess-btn ess-btn-pri">
              {savingPolicy ? 'Saving Policy...' : 'Save Governance Policy'}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
