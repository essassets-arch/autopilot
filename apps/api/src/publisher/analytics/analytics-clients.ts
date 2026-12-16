import type { FetchLike } from '../google-auth/google-oauth.service.js';

export interface AdMobReportRow {
  dimensionValues?: Record<string, { value?: string; displayLabel?: string }>;
  metricValues?: Record<
    string,
    { integerValue?: string; doubleValue?: number; microsValue?: string }
  >;
}

interface AdMobStreamChunk {
  header?: {
    dateRange?: unknown;
    localizationSettings?: { currencyCode?: string };
  };
  row?: AdMobReportRow;
  footer?: { matchingRowCount?: string };
}

export class AnalyticsUpstreamError extends Error {
  constructor(
    public readonly provider: 'ADMOB' | 'GA4',
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AnalyticsUpstreamError';
  }
}

function toAdMobDateObj(isoDate: string): { year: number; month: number; day: number } {
  const [y, m, d] = isoDate.split('-').map((n) => Number(n));
  return { year: y!, month: m!, day: d! };
}

export class AdMobReportingClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async generateNetworkReport(params: {
    accessToken: string;
    publisherId: string;
    currencyCode: string;
    startDate: string;
    endDate: string;
  }): Promise<{ currencyCode: string; rows: AdMobReportRow[] }> {
    const url = `https://admob.googleapis.com/v1beta/accounts/${params.publisherId}/networkReport:generate`;
    return this.executeReport(url, {
      reportSpec: {
        dateRange: {
          startDate: toAdMobDateObj(params.startDate),
          endDate: toAdMobDateObj(params.endDate),
        },
        dimensions: ['DATE', 'APP', 'AD_UNIT', 'COUNTRY', 'FORMAT'],
        metrics: ['AD_REQUESTS', 'MATCHED_REQUESTS', 'IMPRESSIONS', 'CLICKS', 'ESTIMATED_EARNINGS'],
        localizationSettings: {
          currencyCode: params.currencyCode,
          languageCode: 'en-US',
        },
      },
    }, params.accessToken, params.currencyCode);
  }

  async generateMediationReport(params: {
    accessToken: string;
    publisherId: string;
    currencyCode: string;
    startDate: string;
    endDate: string;
  }): Promise<{ currencyCode: string; rows: AdMobReportRow[] }> {
    const url = `https://admob.googleapis.com/v1beta/accounts/${params.publisherId}/mediationReport:generate`;
    return this.executeReport(url, {
      reportSpec: {
        dateRange: {
          startDate: toAdMobDateObj(params.startDate),
          endDate: toAdMobDateObj(params.endDate),
        },
        dimensions: ['DATE', 'APP', 'AD_UNIT', 'AD_SOURCE', 'COUNTRY', 'FORMAT'],
        metrics: ['IMPRESSIONS', 'CLICKS', 'ESTIMATED_EARNINGS'],
        localizationSettings: {
          currencyCode: params.currencyCode,
          languageCode: 'en-US',
        },
      },
    }, params.accessToken, params.currencyCode);
  }

  private async executeReport(
    url: string,
    body: unknown,
    accessToken: string,
    fallbackCurrency: string,
  ): Promise<{ currencyCode: string; rows: AdMobReportRow[] }> {
    const res = await this.fetchFn(url, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      const errObj = parsed as { error?: { message?: string; status?: string } } | null;
      throw new AnalyticsUpstreamError(
        'ADMOB',
        res.status,
        errObj?.error?.status ?? `ADMOB_HTTP_${res.status}`,
        errObj?.error?.message ?? `Google AdMob reporting request failed (${res.status}).`,
      );
    }

    const chunks = Array.isArray(parsed) ? (parsed as AdMobStreamChunk[]) : [];
    let currencyCode = fallbackCurrency;
    const rows: AdMobReportRow[] = [];

    for (const chunk of chunks) {
      if (chunk.header?.localizationSettings?.currencyCode) {
        currencyCode = chunk.header.localizationSettings.currencyCode;
      }
      if (chunk.row) {
        rows.push(chunk.row);
      }
    }

    return { currencyCode, rows };
  }
}

export interface Ga4ReportRow {
  date: string;
  countryCode: string;
  platform: string;
  activeUsers: number;
  newUsers: number;
}

export class Ga4AnalyticsClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async runAudienceReport(params: {
    accessToken: string;
    propertyId: string;
    startDate: string;
    endDate: string;
  }): Promise<Ga4ReportRow[]> {
    const url = `https://analyticsdata.googleapis.com/v1beta/properties/${params.propertyId}:runReport`;
    const res = await this.fetchFn(url, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: params.startDate, endDate: params.endDate }],
        dimensions: [
          { name: 'date' },
          { name: 'countryId' },
          { name: 'operatingSystem' },
        ],
        metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }],
        limit: 10000,
      }),
    });

    const json = (await res.json()) as {
      rows?: Array<{
        dimensionValues?: Array<{ value?: string }>;
        metricValues?: Array<{ value?: string }>;
      }>;
      error?: { message?: string; status?: string };
    };

    if (!res.ok) {
      throw new AnalyticsUpstreamError(
        'GA4',
        res.status,
        json?.error?.status ?? `GA4_HTTP_${res.status}`,
        json?.error?.message ?? `GA4 reporting request failed (${res.status}).`,
      );
    }

    const out: Ga4ReportRow[] = [];
    for (const row of json.rows ?? []) {
      const rawDate = row.dimensionValues?.[0]?.value ?? '';
      const isoDate =
        rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : rawDate;
      const rawCountry = (row.dimensionValues?.[1]?.value ?? '').trim().toUpperCase();
      const rawOs = (row.dimensionValues?.[2]?.value ?? '').trim().toUpperCase();
      const country = rawCountry === '(NOT SET)' || rawCountry === 'ZZ' ? '' : rawCountry.slice(0, 8);
      const os = rawOs === '(NOT SET)' ? '' : rawOs.slice(0, 32);
      const activeUsers = Number(row.metricValues?.[0]?.value ?? '0') || 0;
      const newUsers = Number(row.metricValues?.[1]?.value ?? '0') || 0;
      if (isoDate) {
        out.push({
          date: isoDate,
          countryCode: country,
          platform: os,
          activeUsers,
          newUsers,
        });
      }
    }
    return out;
  }
}
