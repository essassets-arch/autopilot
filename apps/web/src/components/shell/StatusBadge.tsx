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
    case 'SYNCED':
    case 'MAPPED':
    case 'VERIFIED':
    case 'PUBLISHED':
    case 'APPLIED':
    case 'DEACTIVATE':
    case 'PASSED':
    case 'ADMIN_GRANT':
    case 'DISMISSED':
    case 'ENABLED':
    case 'ENFORCED':
    case 'SUCCEEDED':
    case 'GA4':
    case 'SDK_TELEMETRY':
      toneClass = 'ess-pill-ok';
      break;
    case 'DEGRADED':
    case 'LIMITED_ACCESS':
    case 'PAUSED':
    case 'PENDING':
    case 'PENDING_APPROVAL':
    case 'DRAFT':
    case 'DRAFT_PENDING_PUBLISH':
    case 'NOT_MAPPED':
    case 'WARNING':
    case 'WAITING':
    case 'DRAINING':
    case 'MUTED':
    case 'SHADOW_MUTED':
    case 'NOT_SYNCED':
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
    case 'BLOCKED':
    case 'BANNED':
    case 'UNRESPONSIVE':
    case 'OFFLINE':
    case 'ADMIN_DEDUCT':
      toneClass = 'ess-pill-bad';
      break;
    default:
      toneClass = '';
  }

  return <span className={`ess-pill ${toneClass}`}>{label ?? formatStatusLabel(status)}</span>;
}
