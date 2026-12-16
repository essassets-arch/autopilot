import type { FetchLike } from '../google-auth/google-oauth.service.js';

export interface GoogleAdMobAccount {
  name: string;
  publisherId: string;
  reportingTimeZone: string;
  currencyCode: string;
}

export interface GoogleAdMobApp {
  name: string;
  appId: string;
  platform: 'ANDROID' | 'IOS' | string;
  manualAppInfo?: { displayName?: string };
  linkedAppInfo?: { appStoreId?: string; displayName?: string };
  appApprovalState?: string;
}

export interface GoogleAdMobAdUnit {
  name: string;
  adUnitId: string;
  appId: string;
  displayName: string;
  adFormat: string;
  adTypes?: string[];
  rewardSettings?: {
    unitAmount?: string;
    unitType?: string;
  };
}

export interface GoogleMediationGroup {
  name: string;
  mediationGroupId?: string;
  displayName?: string;
  targeting?: {
    platform?: string;
    format?: string;
    adUnitIds?: string[];
  };
  state?: string;
  mediationGroupLines?: Record<string, unknown>;
}

export interface GoogleAdSource {
  name: string;
  adSourceId: string;
  title: string;
}

export interface GoogleAdUnitMapping {
  name: string;
  adUnitConfigurations?: Record<string, string>;
  adapterId?: string;
  state?: string;
  displayName?: string;
}

export class AdMobApiError extends Error {
  readonly statusCode: number;
  readonly googleStatus: string;
  readonly isLimitedAccess403: boolean;
  readonly guidance: string;

  constructor(params: {
    statusCode: number;
    googleStatus: string;
    message: string;
    isLimitedAccess403?: boolean;
    guidance: string;
  }) {
    super(params.message);
    this.statusCode = params.statusCode;
    this.googleStatus = params.googleStatus;
    this.isLimitedAccess403 = Boolean(params.isLimitedAccess403);
    this.guidance = params.guidance;
  }
}

export class AdMobApiClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? fetch;
  }

  private async requestJson<T>(
    url: string,
    accessToken: string,
    init: RequestInit = {},
  ): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const maxAttempts = method === 'GET' ? 2 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const res = await this.fetchFn(url, {
        ...init,
        method,
        signal: init.signal ?? AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        },
      });

      const rawText = await res.text();
      let json: Record<string, unknown> = {};
      if (rawText) {
        try {
          json = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          json = {};
        }
      }

      if (res.ok) {
        return json as T;
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }

      const errorObj = (json.error ?? {}) as {
        code?: number;
        status?: string;
        message?: string;
      };
      const googleStatus = errorObj.status ?? `HTTP_${res.status}`;
      const message =
        errorObj.message || `Google AdMob API returned HTTP ${res.status}.`;

      if (res.status === 403) {
        throw new AdMobApiError({
          statusCode: 403,
          googleStatus,
          isLimitedAccess403: true,
          message,
          guidance:
            'This operation requires the admob.monetization OAuth scope and Google AdMob limited-access allowlisting on your connected Google account. Read-only features remain available, and no fake local resource was created.',
        });
      }

      throw new AdMobApiError({
        statusCode: res.status,
        googleStatus,
        message,
        guidance:
          res.status === 401
            ? 'Reauthorize your Google AdMob OAuth connection.'
            : 'Verify the request parameters and try again.',
      });
    }

    throw new Error('Unexpected AdMob API retry exit');
  }

  async listAccounts(accessToken: string): Promise<GoogleAdMobAccount[]> {
    const accounts: GoogleAdMobAccount[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL('https://admob.googleapis.com/v1/accounts');
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        account?: GoogleAdMobAccount[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.account) {
        accounts.push(...res.account);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return accounts;
  }

  async listApps(accessToken: string, accountResourceName: string): Promise<GoogleAdMobApp[]> {
    const apps: GoogleAdMobApp[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(`https://admob.googleapis.com/v1beta/${accountResourceName}/apps`);
      url.searchParams.set('pageSize', '1000');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        apps?: GoogleAdMobApp[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.apps) {
        apps.push(...res.apps);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return apps;
  }

  async createApp(
    accessToken: string,
    accountResourceName: string,
    body: {
      platform: 'ANDROID' | 'IOS';
      manualAppInfo?: { displayName: string };
      linkedAppInfo?: { appStoreId: string };
    },
  ): Promise<GoogleAdMobApp> {
    return this.requestJson<GoogleAdMobApp>(
      `https://admob.googleapis.com/v1beta/${accountResourceName}/apps`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }

  async listAdUnits(
    accessToken: string,
    accountResourceName: string,
  ): Promise<GoogleAdMobAdUnit[]> {
    const units: GoogleAdMobAdUnit[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(`https://admob.googleapis.com/v1beta/${accountResourceName}/adUnits`);
      url.searchParams.set('pageSize', '1000');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        adUnits?: GoogleAdMobAdUnit[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.adUnits) {
        units.push(...res.adUnits);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return units;
  }

  async createAdUnit(
    accessToken: string,
    accountResourceName: string,
    body: {
      appId: string;
      displayName: string;
      adFormat: string;
      adTypes: string[];
      rewardSettings?: { unitAmount: string; unitType: string };
    },
  ): Promise<GoogleAdMobAdUnit> {
    return this.requestJson<GoogleAdMobAdUnit>(
      `https://admob.googleapis.com/v1beta/${accountResourceName}/adUnits`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }

  async listMediationGroups(
    accessToken: string,
    accountResourceName: string,
  ): Promise<GoogleMediationGroup[]> {
    const groups: GoogleMediationGroup[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(
        `https://admob.googleapis.com/v1beta/${accountResourceName}/mediationGroups`,
      );
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        mediationGroups?: GoogleMediationGroup[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.mediationGroups) {
        groups.push(...res.mediationGroups);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return groups;
  }

  async createMediationGroup(
    accessToken: string,
    accountResourceName: string,
    body: Record<string, unknown>,
  ): Promise<GoogleMediationGroup> {
    return this.requestJson<GoogleMediationGroup>(
      `https://admob.googleapis.com/v1beta/${accountResourceName}/mediationGroups`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }

  async listAdSources(
    accessToken: string,
    accountResourceName: string,
  ): Promise<GoogleAdSource[]> {
    const sources: GoogleAdSource[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(`https://admob.googleapis.com/v1beta/${accountResourceName}/adSources`);
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        adSources?: GoogleAdSource[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.adSources) {
        sources.push(...res.adSources);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return sources;
  }

  async listAdUnitMappings(
    accessToken: string,
    adUnitResourceName: string,
  ): Promise<GoogleAdUnitMapping[]> {
    const mappings: GoogleAdUnitMapping[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(
        `https://admob.googleapis.com/v1beta/${adUnitResourceName}/adUnitMappings`,
      );
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.requestJson<{
        adUnitMappings?: GoogleAdUnitMapping[];
        nextPageToken?: string;
      }>(url.toString(), accessToken);

      if (res.adUnitMappings) {
        mappings.push(...res.adUnitMappings);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);

    return mappings;
  }

  async createAdUnitMapping(
    accessToken: string,
    adUnitResourceName: string,
    body: {
      displayName: string;
      adapterId: string;
      adUnitConfigurations: Record<string, string>;
    },
  ): Promise<GoogleAdUnitMapping> {
    return this.requestJson<GoogleAdUnitMapping>(
      `https://admob.googleapis.com/v1beta/${adUnitResourceName}/adUnitMappings`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  }
}
