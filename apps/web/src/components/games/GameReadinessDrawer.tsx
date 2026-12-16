'use client';

import Link from 'next/link';
import { ArrowRight, CheckCircle2, CircleAlert, ShieldAlert, X } from 'lucide-react';
import { formatInteger } from '@/lib/formatters';
import type { EnrichedGameSummaryDto } from '@/lib/publisher-types';
import { StatusBadge } from '@/components/shell/StatusBadge';

interface GameReadinessDrawerProps {
  game: EnrichedGameSummaryDto | null;
  onClose: () => void;
}

export function GameReadinessDrawer({ game, onClose }: GameReadinessDrawerProps) {
  if (!game || !game.monetizationSnapshot) {
    return null;
  }

  const snap = game.monetizationSnapshot;
  const checklist = snap.readinessChecklist;

  const steps = [
    {
      key: 'registered',
      label: 'Platform Core game registered',
      ok: checklist.gameRegistered,
      detail: `Game key: ${game.gameKey}`,
      fixHref: null,
    },
    {
      key: 'play',
      label: 'Google Play package linked',
      ok: checklist.playLinked,
      detail: snap.links.playPackageName
        ? `Linked package: ${snap.links.playPackageName}`
        : 'Not linked to Play Console package',
      fixHref: `/super-admin/publisher/google-play`,
    },
    {
      key: 'admob',
      label: 'Google AdMob app mapped',
      ok: checklist.adMobMapped,
      detail: `${snap.links.adMobAppsCount} app(s), ${snap.links.adMobUnitsCount} unit(s) · Write status: ${checklist.adMobWriteStatus}`,
      fixHref: `/super-admin/publisher/admob`,
    },
    {
      key: 'unity',
      label: 'Unity Ads project linked',
      ok: checklist.unityAdsLinked,
      detail: snap.links.unityAdsLinked
        ? `Unity Game ID(s): ${snap.links.unityGameIds.join(', ') || 'Mapped'}`
        : 'Not yet linked to a Unity Ads app',
      fixHref: `/super-admin/publisher/unity-ads?tab=apps`,
    },
    {
      key: 'ga4',
      label: 'GA4 Property linked',
      ok: checklist.ga4Linked,
      detail: snap.links.ga4PropertyId
        ? `Property ID: ${snap.links.ga4PropertyId}`
        : 'Assign numeric GA4 Property ID for active/new user telemetry',
      fixHref: `/super-admin/publisher/analytics?tab=audience&gameId=${game.id}`,
    },
    {
      key: 'sdk',
      label: 'SDK client key provisioned',
      ok: checklist.sdkKeyProvisioned,
      detail: checklist.sdkKeyProvisioned
        ? 'SHA-256 SDK key active in Core'
        : 'No SDK key provisioned',
      fixHref: `/super-admin/publisher/games/${game.id}`,
    },
    {
      key: 'config',
      label: 'Remote Configuration published (Ed25519)',
      ok: checklist.remoteConfigPublished,
      detail: checklist.remoteConfigPublished
        ? `${snap.links.publishedConfigCount} published version(s)`
        : `${snap.links.draftConfigCount} DRAFT version(s) awaiting approval & publish`,
      fixHref: `/super-admin/publisher/games/${game.id}`,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#0e1730]/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label={`Fix Integration — ${game.displayName}`}
        className="relative z-10 m-3 flex w-[min(480px,calc(100%-24px))] flex-col rounded-[26px] bg-[var(--surface)] shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-6 pt-5 pb-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              Game Readiness &amp; Fix Integration
            </span>
            <h3 className="m-0 mt-0.5 text-[22px] font-extrabold text-[var(--ink)]">
              {game.displayName}
            </h3>
            <span className="mono text-xs text-[var(--muted)]">{game.gameKey}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close readiness drawer"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
          {/* Score Progress */}
          <div className="rounded-2xl bg-[var(--soft)] p-4">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Integration Readiness Score</span>
              <span className="text-[var(--blue)]">
                {checklist.completedCount} / {checklist.totalCount} ({checklist.scorePct}%)
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--line)]">
              <div
                className="h-full rounded-full bg-[var(--blue)] transition-all"
                style={{ width: `${checklist.scorePct}%` }}
              />
            </div>

            {checklist.adMobWriteStatus === 'LIMITED_403' && (
              <div className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--sun-s)] px-3 py-2 text-[11px] font-medium text-[#7b4900] dark:text-[var(--sun)]">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Google AdMob account reporting is active, but unit creation is currently LIMITED_403 awaiting Google write allowlist.
                </span>
              </div>
            )}
          </div>

          {/* 30d Snapshot */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-2xl border border-[var(--line)] p-3">
              <span className="text-[var(--muted)]">AdMob 30d Revenue</span>
              <p className="disp mt-1 mb-0 text-base font-extrabold">
                {snap.performance.period30dAdMobRevenueLabel ?? 'Unavailable'}
              </p>
              <span className="text-[11px] text-[var(--muted)]">
                {formatInteger(Number(snap.performance.period30dAdMobImpressions))} impr
              </span>
            </div>
            <div className="rounded-2xl border border-[var(--line)] p-3">
              <span className="text-[var(--muted)]">Unity Ads 30d Revenue</span>
              <p className="disp mt-1 mb-0 text-base font-extrabold">
                {snap.performance.period30dUnityRevenueUsd
                  ? `USD ${snap.performance.period30dUnityRevenueUsd}`
                  : 'Unavailable'}
              </p>
              <span className="text-[11px] text-[var(--muted)]">
                {formatInteger(Number(snap.performance.period30dUnityStarts))} starts
              </span>
            </div>
          </div>

          {/* 7-Step Checklist */}
          <div className="space-y-2">
            <h4 className="m-0 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              Readiness Checklist
            </h4>
            {steps.map((step) => (
              <div
                key={step.key}
                className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] px-4 py-3 text-xs"
              >
                <div className="flex items-start gap-2.5">
                  {step.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mint)]" />
                  ) : (
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--sun)]" />
                  )}
                  <div>
                    <b className="block text-[var(--ink)]">{step.label}</b>
                    <span className="text-[var(--muted)]">{step.detail}</span>
                  </div>
                </div>
                {!step.ok && step.fixHref ? (
                  <Link
                    href={step.fixHref}
                    onClick={onClose}
                    className="ess-btn pri shrink-0 py-1 px-3 text-[11px]"
                  >
                    Fix
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                ) : (
                  <StatusBadge status={step.ok ? 'CONNECTED' : 'PENDING'} label={step.ok ? 'Ready' : 'Pending'} />
                )}
              </div>
            ))}
          </div>
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-6 py-4">
          <Link
            href={`/super-admin/publisher/games/${game.id}`}
            onClick={onClose}
            className="ess-btn text-xs"
          >
            Open 5-tab Game Studio
          </Link>
          <button type="button" onClick={onClose} className="ess-btn pri text-xs">
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
