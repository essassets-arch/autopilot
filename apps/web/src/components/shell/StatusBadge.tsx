'use client';

function formatStatusLabel(status: string): string {
  return status
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  let toneClass = '';
  switch (status) {
    case 'HEALTHY':
    case 'CONNECTED':
    case 'ACTIVE':
    case 'SUCCESS':
    case 'PUBLISHED':
    case 'APPLIED':
    case 'DEACTIVATE':
      toneClass = 'ess-pill-ok';
      break;
    case 'DEGRADED':
    case 'LIMITED_ACCESS':
    case 'PAUSED':
    case 'PENDING':
    case 'PENDING_APPROVAL':
    case 'DRAFT':
    case 'DRAFT_PENDING_PUBLISH':
      toneClass = 'ess-pill-warn';
      break;
    case 'DISCONNECTED':
    case 'REVOKED':
    case 'ERROR':
    case 'DENIED':
    case 'FAILED':
    case 'REJECTED':
    case 'DISABLED':
    case 'ACTIVATE':
      toneClass = 'ess-pill-bad';
      break;
    default:
      toneClass = '';
  }

  return <span className={`ess-pill ${toneClass}`}>{label ?? formatStatusLabel(status)}</span>;
}
