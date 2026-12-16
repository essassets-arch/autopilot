export function utcTodayBounds(now: Date = new Date()): {
  start: Date;
  end: Date;
  iso: string;
} {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    start,
    end: start,
    iso: start.toISOString().slice(0, 10),
  };
}

export function addUtcDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function parseUtcIsoDate(isoDate: string): Date {
  const [y = 1970, m = 1, d = 1] = isoDate.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIsoDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function formatMicrosToDecimal(micros: bigint): string {
  const sign = micros < 0n ? '-' : '';
  const abs = micros < 0n ? -micros : micros;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0').slice(0, 2);
  return `${sign}${whole.toString()}.${frac}`;
}

export function calcPct(
  numerator: bigint | number,
  denominator: bigint | number,
  decimals = 2,
): string | null {
  const den = typeof denominator === 'bigint' ? Number(denominator) : denominator;
  if (den <= 0) return null;
  const num = typeof numerator === 'bigint' ? Number(numerator) : numerator;
  return ((num / den) * 100).toFixed(decimals);
}

export function calcEcpm(earningsMicros: bigint, impressionsOrStarts: bigint): string | null {
  if (impressionsOrStarts <= 0n) return null;
  const revenueDollars = Number(earningsMicros) / 1_000_000;
  return ((revenueDollars / Number(impressionsOrStarts)) * 1000).toFixed(2);
}

export function enumerateIsoDateRange(startIso: string, endIso: string, maxDays = 62): string[] {
  const start = parseUtcIsoDate(startIso);
  const end = parseUtcIsoDate(endIso);
  const spanDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (spanDays <= 0 || spanDays > maxDays) {
    return [];
  }
  const dates: string[] = [];
  for (let i = 0; i < spanDays; i++) {
    dates.push(toIsoDateString(addUtcDays(start, i)));
  }
  return dates;
}

export interface UnityWindowAggregate {
  revenueMicros: bigint;
  adRequests: bigint;
  availableCount: bigint;
  starts: bigint;
  views: bigint;
  rowCount: number;
}

export interface SerializedUnityWindow {
  revenueMicros: string;
  revenueUsd: string | null;
  adRequests: string;
  availableCount: string;
  starts: string;
  views: string;
  fillRatePct: string | null;
  completionRatePct: string | null;
  eCpmUsd: string | null;
  hasData: boolean;
}

export function serializeUnityWindow(agg: UnityWindowAggregate): SerializedUnityWindow {
  const hasData = agg.rowCount > 0;
  return {
    revenueMicros: agg.revenueMicros.toString(),
    revenueUsd: hasData ? formatMicrosToDecimal(agg.revenueMicros) : null,
    adRequests: agg.adRequests.toString(),
    availableCount: agg.availableCount.toString(),
    starts: agg.starts.toString(),
    views: agg.views.toString(),
    fillRatePct: calcPct(agg.availableCount, agg.adRequests),
    completionRatePct: calcPct(agg.views, agg.starts),
    eCpmUsd: calcEcpm(agg.revenueMicros, agg.starts),
    hasData,
  };
}
