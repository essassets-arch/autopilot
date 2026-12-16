import type { FetchLike } from '../google-auth/google-oauth.service.js';

export class PlayApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PlayApiError';
  }
}

export interface PlayReviewItem {
  reviewId: string;
  authorName?: string;
  comments?: Array<{
    userComment?: {
      text?: string;
      starRating?: number;
      lastModified?: { seconds?: string; nanos?: number };
      appVersionName?: string;
      device?: string;
    };
    developerComment?: {
      text?: string;
      lastModified?: { seconds?: string; nanos?: number };
    };
  }>;
}

export interface PlayTrack {
  track: string;
  releases?: Array<{
    name?: string;
    versionCodes?: string[];
    status?: string;
    userFraction?: number;
    releaseNotes?: Array<{ language?: string; text?: string }>;
  }>;
}

export interface VitalsMetricRow {
  startTime?: { year?: number; month?: number; day?: number };
  dimensions?: Array<{ dimension?: string; stringValue?: string; int64Value?: string }>;
  metrics?: Array<{ metric?: string; decimalValue?: { value?: string } }>;
}

const PUBLISHER_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const REPORTING_BASE = 'https://playdeveloperreporting.googleapis.com/v1beta1/apps';

export class GooglePlayApiClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? fetch;
  }

  private async requestJson<T>(
    url: string,
    accessToken: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const res = await this.fetchFn(url, {
      method: init.method ?? 'GET',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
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
      const err = parsed as { error?: { message?: string; status?: string } } | null;
      throw new PlayApiError(
        res.status,
        err?.error?.status ?? `PLAY_HTTP_${res.status}`,
        err?.error?.message ?? `Google Play API call failed (${res.status}).`,
      );
    }

    return (parsed ?? {}) as T;
  }

  async insertEdit(accessToken: string, packageName: string): Promise<{ id: string; expiryTimeSeconds?: string }> {
    return this.requestJson(`${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits`, accessToken, {
      method: 'POST',
      body: {},
    });
  }

  async listTracks(accessToken: string, packageName: string, editId: string): Promise<{ tracks?: PlayTrack[] }> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/tracks`,
      accessToken,
    );
  }

  async listListings(
    accessToken: string,
    packageName: string,
    editId: string,
  ): Promise<{
    listings?: Array<{
      language?: string;
      title?: string;
      shortDescription?: string;
      fullDescription?: string;
    }>;
  }> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/listings`,
      accessToken,
    );
  }

  async listListingImages(
    accessToken: string,
    packageName: string,
    editId: string,
    language: string,
    imageType = 'icon',
  ): Promise<{
    images?: Array<{
      id?: string;
      url?: string;
      sha1?: string;
      sha256?: string;
    }>;
  }> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/listings/${encodeURIComponent(language)}/${encodeURIComponent(imageType)}`,
      accessToken,
    );
  }

  async updateTrack(
    accessToken: string,
    packageName: string,
    editId: string,
    track: string,
    body: {
      releases: Array<{
        name: string;
        versionCodes: string[];
        status: string;
        userFraction?: number;
        releaseNotes?: Array<{ language: string; text: string }>;
      }>;
    },
  ): Promise<PlayTrack> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/tracks/${encodeURIComponent(track)}`,
      accessToken,
      { method: 'PUT', body },
    );
  }

  async validateEdit(accessToken: string, packageName: string, editId: string) {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}:validate`,
      accessToken,
      { method: 'POST', body: {} },
    );
  }

  async commitEdit(accessToken: string, packageName: string, editId: string) {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}:commit`,
      accessToken,
      { method: 'POST', body: {} },
    );
  }

  async deleteEdit(accessToken: string, packageName: string, editId: string) {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}`,
      accessToken,
      { method: 'DELETE' },
    );
  }

  async listReviews(accessToken: string, packageName: string): Promise<{ reviews?: PlayReviewItem[] }> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/reviews`,
      accessToken,
    );
  }

  async replyToReview(
    accessToken: string,
    packageName: string,
    reviewId: string,
    replyText: string,
  ): Promise<{ result?: { replyText?: string; lastEdited?: { seconds?: string } } }> {
    return this.requestJson(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/reviews/${encodeURIComponent(reviewId)}:reply`,
      accessToken,
      { method: 'POST', body: { replyText } },
    );
  }

  async listInAppProducts(accessToken: string, packageName: string) {
    return this.requestJson<{
      inappproduct?: Array<{
        sku?: string;
        status?: string;
        purchaseType?: string;
        defaultLanguage?: string;
        defaultPrice?: { currency?: string; priceMicros?: string };
        listings?: Record<string, { title?: string; description?: string }>;
      }>;
    }>(`${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/inappproducts`, accessToken);
  }

  async listSubscriptions(accessToken: string, packageName: string) {
    return this.requestJson<{
      subscriptions?: Array<{
        productId?: string;
        basePlans?: Array<{ basePlanId?: string; state?: string }>;
        listings?: Array<{ title?: string; languageCode?: string }>;
      }>;
    }>(`${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/monetization/subscriptions`, accessToken);
  }

  async listVoidedPurchases(accessToken: string, packageName: string) {
    return this.requestJson<{
      voidedPurchases?: Array<{
        orderId?: string;
        purchaseToken?: string;
        purchaseTimeMillis?: string;
        voidedTimeMillis?: string;
        voidedSource?: number;
        voidedReason?: number;
      }>;
    }>(`${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/purchases/voidedpurchases`, accessToken);
  }

  async getProductPurchase(
    accessToken: string,
    packageName: string,
    productId: string,
    token: string,
  ) {
    return this.requestJson<Record<string, unknown>>(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`,
      accessToken,
    );
  }

  async acknowledgeProductPurchase(
    accessToken: string,
    packageName: string,
    productId: string,
    token: string,
  ) {
    return this.requestJson<Record<string, unknown>>(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`,
      accessToken,
      { method: 'POST', body: {} },
    );
  }

  async getSubscriptionV2(accessToken: string, packageName: string, token: string) {
    return this.requestJson<Record<string, unknown>>(
      `${PUBLISHER_BASE}/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`,
      accessToken,
    );
  }

  async queryVitalsMetricSet(
    accessToken: string,
    packageName: string,
    metricSet: 'crashRateMetricSet' | 'anrRateMetricSet',
    startIso: string,
    endIso: string,
  ): Promise<{ rows?: VitalsMetricRow[] }> {
    const parse = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y, month: m, day: d };
    };
    const metrics =
      metricSet === 'crashRateMetricSet'
        ? ['crashRate', 'userPerceivedCrashRate', 'distinctUsers']
        : ['anrRate', 'userPerceivedAnrRate', 'distinctUsers'];

    return this.requestJson(
      `${REPORTING_BASE}/${encodeURIComponent(packageName)}/${metricSet}:query`,
      accessToken,
      {
        method: 'POST',
        body: {
          timelineSpec: {
            aggregationPeriod: 'DAILY',
            startTime: parse(startIso),
            endTime: parse(endIso),
          },
          metrics,
          dimensions: ['versionCode', 'countryCode'],
          pageSize: 500,
        },
      },
    );
  }
}
