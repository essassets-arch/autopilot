'use client';

import { AlertTriangle, Lock, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';

export function LoadingCards({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="ess-card h-28 animate-pulse p-5">
          <div className="h-3 w-24 rounded-full bg-[var(--soft)]" />
          <div className="mt-4 h-7 w-20 rounded-full bg-[var(--soft)]" />
          <div className="mt-3 h-2.5 w-32 rounded-full bg-[var(--soft)]" />
        </div>
      ))}
    </div>
  );
}

export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="ess-card space-y-3 p-5" aria-busy="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="h-11 animate-pulse rounded-2xl bg-[var(--soft)]" />
      ))}
    </div>
  );
}

export function ErrorBlock({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="ess-card flex flex-col items-start justify-between gap-4 border-2 border-[var(--coral-s)] p-5 sm:flex-row sm:items-center"
    >
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-[var(--coral-s)] p-2 text-[var(--coral)]">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[var(--ink)]">{title}</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="ess-btn ess-btn-danger">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[20px] bg-[var(--soft)] px-6 py-10 text-center">
      {icon && (
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--blue)] shadow-sm">
          {icon}
        </div>
      )}
      <h3 className="disp text-lg font-bold text-[var(--ink)]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--muted)]">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function PermissionDeniedBlock({ permission }: { permission: string }) {
  return (
    <div className="ess-card flex items-start gap-3 p-6">
      <div className="rounded-xl bg-[var(--sun-s)] p-2.5 text-[#a76500]">
        <Lock className="h-5 w-5" />
      </div>
      <div>
        <h3 className="text-base font-bold text-[var(--ink)]">Insufficient Permissions</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Your account lacks the required permission (<code className="mono">{permission}</code>) to access this section.
        </p>
      </div>
    </div>
  );
}
