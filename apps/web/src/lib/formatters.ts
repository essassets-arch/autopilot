export function formatRelativeDate(value: string | null | undefined): string {
  if (!value) {
    return 'Never';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatInteger(value: number | string | null | undefined): string {
  if (value === null || value === undefined) {
    return 'Unavailable';
  }
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) {
    return 'Unavailable';
  }
  return new Intl.NumberFormat('en-US').format(numeric);
}

export function healthBadgeTone(status: string): 'emerald' | 'amber' | 'rose' | 'slate' {
  switch (status) {
    case 'HEALTHY':
    case 'CONNECTED':
    case 'ACTIVE':
    case 'SUCCESS':
      return 'emerald';
    case 'DEGRADED':
    case 'LIMITED_ACCESS':
    case 'PAUSED':
      return 'amber';
    case 'DISCONNECTED':
    case 'REVOKED':
    case 'ERROR':
    case 'DENIED':
    case 'FAILED':
      return 'rose';
    default:
      return 'slate';
  }
}
