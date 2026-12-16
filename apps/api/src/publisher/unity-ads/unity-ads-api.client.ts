import type { FetchLike } from '../google-auth/google-oauth.service.js';

export interface UnityServiceAccountCredentials {
  keyId: string;
  secretKey: string;
}

export interface UnityAdsApplicationDto {
  id: string;
  name: string;
  gameId: number | null;
  platform: string;
  iconUrl: string | null;
  projectId: string | null;
  storeId: string | null;
  store: string | null;
  testMode: 'forceAll' | 'forceOff' | null;
  kidsSettings: boolean;
  coppa: boolean | null;
  mixedAudience: boolean | null;
}

export interface UnityAdsPlacementDto {
  id: string;
  key: string;
  name: string;
  gameId: number | null;
  adFormat: 'rewarded' | 'interstitial' | 'banner' | 'native' | 'rewarded_offers' | string;
  status: 'active' | 'paused' | string;
  adFormatConfigurations?: {
    bannerRefreshRate?: number;
    [key: string]: unknown;
  };
  applicationId: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnityAdsTestDeviceDto {
  id: string;
  platform: string | null;
  name: string;
  advertisingId: string;
}

export interface UnityAdsStatsRow {
  reportDate: string;
  unityGameId: string;
  platform: string;
  countryCode: string;
  placementKey: string;
  adRequests: number;
  availableCount: number;
  starts: number;
  views: number;
  revenueUsd: number;
}

export class UnityAdsApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly guidance: string;
  readonly isOrganizationNotMigrated: boolean;

  constructor(params: {
    statusCode: number;
    code: string;
    message: string;
    guidance: string;
    isOrganizationNotMigrated?: boolean;
  }) {
    super(params.message);
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.guidance = params.guidance;
    this.isOrganizationNotMigrated = Boolean(params.isOrganizationNotMigrated);
  }
}

const PUBLISHER_API_BASE = 'https://services.api.unity.com/ads/publisher';
const STATS_API_BASE = 'https://monetization.api.unity.com/stats/v1/operate';

function buildBasicAuthHeader(creds: UnityServiceAccountCredentials): string {
  const token = Buffer.from(`${creds.keyId}:${creds.secretKey}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseUnityStatsCsv(csvText: string): UnityAdsStatsRow[] {
  const normalized = csvText.replace(/^\uFEFF/, '').trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return [];
  }

  const headers = parseCsvLine(lines[0] ?? '').map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  const findIdx = (...candidates: string[]) =>
    candidates.map((c) => headers.indexOf(c)).find((idx) => idx >= 0) ?? -1;

  const dateIdx = findIdx('date', 'timestamp', 'time');
  const gameIdx = findIdx('source_game_id', 'game', 'gameid', 'sourcegameid');
  const platformIdx = findIdx('platform', 'os');
  const countryIdx = findIdx('country', 'countrycode');
  const placementIdx = findIdx('placement', 'placementid', 'placement_id');
  const reqIdx = findIdx('adrequest_count', 'adrequestcount', 'requests');
  const availIdx = findIdx('available_sum', 'availablesum', 'available');
  const startIdx = findIdx('start_count', 'startcount', 'starts', 'impressions');
  const viewIdx = findIdx('view_count', 'viewcount', 'views');
  const revIdx = findIdx('revenue_sum', 'revenuesum', 'revenue');

  const rows: UnityAdsStatsRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i] ?? '');
    if (cells.length === 0) continue;

    const rawDate = dateIdx >= 0 ? (cells[dateIdx] ?? '') : '';
    const dateMatch = rawDate.match(/\d{4}-\d{2}-\d{2}/);
    const reportDate = dateMatch ? dateMatch[0] : rawDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      continue;
    }

    const toNum = (idx: number): number => {
      if (idx < 0 || idx >= cells.length) return 0;
      const n = Number(cells[idx]);
      return Number.isFinite(n) ? n : 0;
    };

    rows.push({
      reportDate,
      unityGameId: gameIdx >= 0 ? (cells[gameIdx] ?? '').trim() : '',
      platform: platformIdx >= 0 ? (cells[platformIdx] ?? '').trim() : '',
      countryCode: countryIdx >= 0 ? (cells[countryIdx] ?? '').trim().toUpperCase().slice(0, 8) : '',
      placementKey: placementIdx >= 0 ? (cells[placementIdx] ?? '').trim() : '',
      adRequests: Math.round(toNum(reqIdx)),
      availableCount: Math.round(toNum(availIdx)),
      starts: Math.round(toNum(startIdx)),
      views: Math.round(toNum(viewIdx)),
      revenueUsd: toNum(revIdx),
    });
  }

  return rows;
}

export class UnityAdsApiClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? fetch;
  }

  private async requestPublisherJson<T>(
    path: string,
    creds: UnityServiceAccountCredentials,
    init: RequestInit = {},
  ): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const maxAttempts = method === 'GET' ? 2 : 1;
    const url = `${PUBLISHER_API_BASE}${path}`;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const res = await this.fetchFn(url, {
        ...init,
        method,
        signal: init.signal ?? AbortSignal.timeout(15_000),
        headers: {
          Authorization: buildBasicAuthHeader(creds),
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        },
      });

      if (res.status === 204) {
        return undefined as T;
      }

      const rawText = await res.text();
      let json: unknown = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }

      if (res.ok) {
        return (json ?? {}) as T;
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }

      const errRecord = (typeof json === 'object' && json !== null ? json : {}) as {
        code?: string;
        error?: string;
        message?: string;
        detail?: string;
      };
      const code = errRecord.code ?? `UNITY_HTTP_${res.status}`;
      const message =
        errRecord.message ||
        errRecord.detail ||
        errRecord.error ||
        `Unity Ads Publisher API returned HTTP ${res.status}.`;
      const isOrganizationNotMigrated = code === 'ORGANIZATION_NOT_MIGRATED';

      throw new UnityAdsApiError({
        statusCode: res.status,
        code,
        message,
        isOrganizationNotMigrated,
        guidance:
          res.status === 401
            ? 'Verify the Unity Cloud Service Account Key ID & Secret Key and ensure it has Ads Publisher Automation role.'
            : isOrganizationNotMigrated
              ? 'This Unity organization is not yet migrated to Ads Unified Platform (Monetization v2).'
              : res.status === 403
                ? 'Ensure the Service Account has Ads Publisher Automation and Ads Publisher Test Devices Automation roles under Monetization.'
                : 'Check the request fields and retry.',
      });
    }

    throw new Error('Unexpected Unity Ads Publisher API retry exit');
  }

  async listApplications(
    organizationId: string,
    creds: UnityServiceAccountCredentials,
  ): Promise<UnityAdsApplicationDto[]> {
    const res = await this.requestPublisherJson<UnityAdsApplicationDto[]>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications`,
      creds,
    );
    return Array.isArray(res) ? res : [];
  }

  async createApplication(
    organizationId: string,
    creds: UnityServiceAccountCredentials,
    body: {
      name: string;
      platform: string;
      store?: string;
      storeId?: string;
      iconUrl?: string;
      projectId?: string;
      projectName?: string;
      privacy?: { coppa: boolean; mixedAudience: boolean };
    },
    dryrun = false,
  ): Promise<UnityAdsApplicationDto> {
    const qs = dryrun ? '?dryrun=true' : '';
    return this.requestPublisherJson<UnityAdsApplicationDto>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications${qs}`,
      creds,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }

  async updateApplicationTestMode(
    organizationId: string,
    applicationId: string,
    creds: UnityServiceAccountCredentials,
    testMode: 'forceAll' | 'forceOff' | null,
    dryrun = false,
  ): Promise<{ id: string; gameId: number | null; testMode: 'forceAll' | 'forceOff' | null }> {
    const qs = dryrun ? '?dryrun=true' : '';
    return this.requestPublisherJson(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications/${encodeURIComponent(applicationId)}/test-mode${qs}`,
      creds,
      {
        method: 'PATCH',
        body: JSON.stringify({ testMode }),
      },
    );
  }

  async listApplicationPlacements(
    organizationId: string,
    applicationId: string,
    creds: UnityServiceAccountCredentials,
    isArchived?: boolean,
  ): Promise<UnityAdsPlacementDto[]> {
    const url = new URL(
      `${PUBLISHER_API_BASE}/public/v1/organizations/${encodeURIComponent(organizationId)}/applications/${encodeURIComponent(applicationId)}/placements`,
    );
    if (typeof isArchived === 'boolean') {
      url.searchParams.set('isArchived', String(isArchived));
    }
    const res = await this.requestPublisherJson<UnityAdsPlacementDto[]>(
      url.pathname.replace(/^\/ads\/publisher/, '') + url.search,
      creds,
    );
    return Array.isArray(res) ? res : [];
  }

  async createPlacement(
    organizationId: string,
    applicationId: string,
    creds: UnityServiceAccountCredentials,
    body: {
      name: string;
      adFormat: string;
      adFormatConfigurations?: { bannerRefreshRate: number };
    },
    dryrun = false,
  ): Promise<UnityAdsPlacementDto> {
    const qs = dryrun ? '?dryrun=true' : '';
    return this.requestPublisherJson<UnityAdsPlacementDto>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications/${encodeURIComponent(applicationId)}/placements${qs}`,
      creds,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }

  async archivePlacement(
    organizationId: string,
    applicationId: string,
    placementId: string,
    creds: UnityServiceAccountCredentials,
    dryrun = false,
  ): Promise<void> {
    const qs = dryrun ? '?dryrun=true' : '';
    await this.requestPublisherJson<void>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications/${encodeURIComponent(applicationId)}/placements/${encodeURIComponent(placementId)}${qs}`,
      creds,
      { method: 'DELETE' },
    );
  }

  async restorePlacement(
    organizationId: string,
    applicationId: string,
    placementId: string,
    creds: UnityServiceAccountCredentials,
    dryrun = false,
  ): Promise<void> {
    const qs = dryrun ? '?dryrun=true' : '';
    await this.requestPublisherJson<void>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/applications/${encodeURIComponent(applicationId)}/placements/${encodeURIComponent(placementId)}/restore${qs}`,
      creds,
      { method: 'PATCH' },
    );
  }

  async listTestDevices(
    organizationId: string,
    creds: UnityServiceAccountCredentials,
  ): Promise<UnityAdsTestDeviceDto[]> {
    const res = await this.requestPublisherJson<UnityAdsTestDeviceDto[]>(
      `/public/v1/organizations/${encodeURIComponent(organizationId)}/test-devices`,
      creds,
    );
    return Array.isArray(res) ? res : [];
  }

  async queryMonetizationStats(
    organizationId: string,
    statsApiKey: string,
    params: {
      startDate: string;
      endDate: string;
    },
  ): Promise<UnityAdsStatsRow[]> {
    const url = new URL(`${STATS_API_BASE}/organizations/${encodeURIComponent(organizationId)}`);
    url.searchParams.set('fields', 'adrequest_count,available_sum,start_count,view_count,revenue_sum');
    url.searchParams.set('scale', 'day');
    url.searchParams.set('groupBy', 'game,platform,country,placement');
    url.searchParams.set('start', `${params.startDate}T00:00:00.000Z`);
    url.searchParams.set('end', `${params.endDate}T23:59:59.999Z`);

    const res = await this.fetchFn(url.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Token ${statsApiKey}`,
        Accept: 'text/csv, application/json',
      },
    });

    if (res.status === 204) {
      return [];
    }

    const rawText = await res.text();
    if (!res.ok) {
      throw new UnityAdsApiError({
        statusCode: res.status,
        code: `UNITY_STATS_HTTP_${res.status}`,
        message: `Unity Monetization Stats API returned HTTP ${res.status}.`,
        guidance:
          res.status === 401 || res.status === 403
            ? 'Verify the Monetization Stats API Access Key generated in Unity Cloud -> Monetization -> API Management.'
            : 'Check the date range and retry stats synchronization.',
      });
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json') || rawText.trim().startsWith('[') || rawText.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(rawText) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { data?: unknown[] }).data)
            ? (parsed as { data: unknown[] }).data
            : [];
        return arr
          .map((item) => {
            const rec = item as Record<string, unknown>;
            const rawDate = String(rec.timestamp ?? rec.date ?? '');
            const reportDate = rawDate.slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return null;
            return {
              reportDate,
              unityGameId: String(rec.source_game_id ?? rec.game ?? rec.gameId ?? ''),
              platform: String(rec.platform ?? ''),
              countryCode: String(rec.country ?? '').toUpperCase().slice(0, 8),
              placementKey: String(rec.placement ?? ''),
              adRequests: Math.round(Number(rec.adrequest_count ?? 0) || 0),
              availableCount: Math.round(Number(rec.available_sum ?? 0) || 0),
              starts: Math.round(Number(rec.start_count ?? 0) || 0),
              views: Math.round(Number(rec.view_count ?? 0) || 0),
              revenueUsd: Number(rec.revenue_sum ?? 0) || 0,
            } satisfies UnityAdsStatsRow;
          })
          .filter((r): r is UnityAdsStatsRow => r !== null);
      } catch {
        // Fallback to CSV parsing if server emitted non-standard JSON
      }
    }

    return parseUnityStatsCsv(rawText);
  }
}
