import crypto from 'node:crypto';
import type { AdMobScopeTier } from '@ess/shared';
import type { Redis } from 'ioredis';
import type { AppEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  decryptSecret,
  encryptSecret,
  randomTokenHex,
} from '../../core/secrets/crypto.service.js';

export type FetchLike = typeof fetch;

export const ADMOB_SCOPES: Record<AdMobScopeTier, readonly string[]> = {
  READ_ONLY: [
    'openid',
    'email',
    'profile',
    'https://www.googleapis.com/auth/admob.readonly',
  ],
  MONETIZATION: [
    'openid',
    'email',
    'profile',
    'https://www.googleapis.com/auth/admob.readonly',
    'https://www.googleapis.com/auth/admob.monetization',
  ],
};

export const GA4_SCOPES: readonly string[] = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/analytics.readonly',
];

export const PLAY_SCOPES: readonly string[] = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/androidpublisher',
  'https://www.googleapis.com/auth/playdeveloperreporting',
];

export type SupportedOAuthProvider = 'ADMOB' | 'GA4' | 'PLAY';

interface StoredGoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string;
}

interface PendingOAuthState {
  provider: SupportedOAuthProvider;
  actorUserId: string;
  actorEmail: string;
  scopeTier?: AdMobScopeTier;
  requestedScopes: readonly string[];
  codeVerifier: string;
  createdAt: number;
}

export class OAuthConfigurationError extends Error {
  readonly code = 'OAUTH_NOT_CONFIGURED';
  constructor(
    message: string,
    public readonly provider?: SupportedOAuthProvider,
  ) {
    super(message);
  }
}

export class GoogleOAuthError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(
    message: string,
    code = 'GOOGLE_OAUTH_ERROR',
    statusCode = 400,
    public readonly provider?: SupportedOAuthProvider,
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

const REQUIRED_PRIMARY_SCOPE: Record<SupportedOAuthProvider, string> = {
  ADMOB: 'https://www.googleapis.com/auth/admob.readonly',
  GA4: 'https://www.googleapis.com/auth/analytics.readonly',
  PLAY: 'https://www.googleapis.com/auth/androidpublisher',
};

export class GoogleOAuthService {
  private readonly fallbackStateStore = new Map<string, PendingOAuthState>();
  private readonly fetchFn: FetchLike;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis | null,
    private readonly env: AppEnv,
    fetchFn?: FetchLike,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  private resolveClientCredentials(
    provider: SupportedOAuthProvider = 'ADMOB',
  ): { clientId: string; clientSecret: string } {
    if (
      provider === 'PLAY' &&
      this.env.PLAY_OAUTH_CLIENT_ID.trim() &&
      this.env.PLAY_OAUTH_CLIENT_SECRET.trim()
    ) {
      return {
        clientId: this.env.PLAY_OAUTH_CLIENT_ID.trim(),
        clientSecret: this.env.PLAY_OAUTH_CLIENT_SECRET.trim(),
      };
    }
    if (
      provider === 'GA4' &&
      this.env.GA4_OAUTH_CLIENT_ID.trim() &&
      this.env.GA4_OAUTH_CLIENT_SECRET.trim()
    ) {
      return {
        clientId: this.env.GA4_OAUTH_CLIENT_ID.trim(),
        clientSecret: this.env.GA4_OAUTH_CLIENT_SECRET.trim(),
      };
    }
    return {
      clientId: this.env.GOOGLE_OAUTH_CLIENT_ID.trim(),
      clientSecret: this.env.GOOGLE_OAUTH_CLIENT_SECRET.trim(),
    };
  }

  isConfigured(provider: SupportedOAuthProvider = 'ADMOB'): boolean {
    const creds = this.resolveClientCredentials(provider);
    return Boolean(creds.clientId && creds.clientSecret);
  }

  private assertConfigured(
    provider: SupportedOAuthProvider = 'ADMOB',
  ): { clientId: string; clientSecret: string } {
    const creds = this.resolveClientCredentials(provider);
    if (!creds.clientId || !creds.clientSecret) {
      throw new OAuthConfigurationError(
        'Google OAuth sign-in is not configured for this workspace yet. Ask an administrator to enable Google API credentials.',
        provider,
      );
    }
    return creds;
  }

  private async saveState(state: string, payload: PendingOAuthState): Promise<void> {
    const key = `ess_pub:oauth_state:${state}`;
    if (this.redis && this.redis.status === 'ready') {
      await this.redis.set(key, JSON.stringify(payload), 'EX', 600);
      return;
    }
    this.fallbackStateStore.set(state, payload);
  }

  private async consumeState(state: string): Promise<PendingOAuthState | null> {
    const key = `ess_pub:oauth_state:${state}`;
    if (this.redis && this.redis.status === 'ready') {
      const raw = await this.redis.get(key);
      if (!raw) return null;
      await this.redis.del(key);
      return JSON.parse(raw) as PendingOAuthState;
    }
    const found = this.fallbackStateStore.get(state) ?? null;
    this.fallbackStateStore.delete(state);
    if (!found) return null;
    if (Date.now() - found.createdAt > 10 * 60 * 1000) {
      return null;
    }
    return found;
  }

  async createProviderAuthorizationUrl(params: {
    provider: SupportedOAuthProvider;
    actorUserId: string;
    actorEmail: string;
    scopeTier?: AdMobScopeTier;
  }): Promise<{ authorizationUrl: string; scopes: readonly string[] }> {
    const creds = this.assertConfigured(params.provider);

    const state = randomTokenHex(24);
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const scopes =
      params.provider === 'ADMOB'
        ? ADMOB_SCOPES[params.scopeTier ?? 'READ_ONLY']
        : params.provider === 'GA4'
          ? GA4_SCOPES
          : PLAY_SCOPES;

    await this.saveState(state, {
      provider: params.provider,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      scopeTier: params.scopeTier,
      requestedScopes: scopes,
      codeVerifier,
      createdAt: Date.now(),
    });

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', creds.clientId);
    url.searchParams.set('redirect_uri', this.env.GOOGLE_OAUTH_REDIRECT_URI);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', scopes.join(' '));
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'select_account consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return { authorizationUrl: url.toString(), scopes };
  }

  async createAdMobAuthorizationUrl(params: {
    actorUserId: string;
    actorEmail: string;
    scopeTier: AdMobScopeTier;
  }): Promise<{ authorizationUrl: string; scopes: readonly string[] }> {
    return this.createProviderAuthorizationUrl({
      provider: 'ADMOB',
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      scopeTier: params.scopeTier,
    });
  }

  async handleOAuthCallback(params: {
    code?: string;
    state?: string;
    error?: string;
    expectedActorUserId?: string | null;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{
    provider: SupportedOAuthProvider;
    connectionId: string;
    googleAccountEmail: string;
    grantedScopes: string[];
    actorUserId: string;
    actorEmail: string;
  }> {
    const pending = params.state ? await this.consumeState(params.state) : null;
    const inferredProvider: SupportedOAuthProvider | undefined = pending?.provider;

    if (params.error) {
      throw new GoogleOAuthError(
        `Google OAuth consent denied or failed: ${params.error}`,
        'OAUTH_DENIED',
        400,
        inferredProvider,
      );
    }
    if (!params.code || !params.state) {
      throw new GoogleOAuthError(
        'Missing OAuth code or state parameter.',
        'OAUTH_INVALID_CALLBACK',
        400,
        inferredProvider,
      );
    }

    if (!pending) {
      throw new GoogleOAuthError(
        'OAuth state is invalid or expired. Please restart connection.',
        'OAUTH_STATE_INVALID',
        400,
      );
    }

    if (params.expectedActorUserId && pending.actorUserId !== params.expectedActorUserId) {
      throw new GoogleOAuthError(
        'OAuth callback session belongs to a different administrator than the initiator.',
        'OAUTH_ACTOR_MISMATCH',
        403,
        pending.provider,
      );
    }

    const provider: SupportedOAuthProvider = pending.provider ?? 'ADMOB';
    const creds = this.assertConfigured(provider);

    const tokenRes = await this.fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: params.code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: this.env.GOOGLE_OAUTH_REDIRECT_URI,
        grant_type: 'authorization_code',
        code_verifier: pending.codeVerifier,
      }).toString(),
    });

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      token_type?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new GoogleOAuthError(
        tokenJson.error_description || tokenJson.error || 'Failed to exchange OAuth authorization code.',
        'OAUTH_TOKEN_EXCHANGE_FAILED',
        502,
        provider,
      );
    }

    const userRes = await this.fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const userJson = (await userRes.json()) as {
      sub?: string;
      email?: string;
    };

    if (!userRes.ok || !userJson.sub || !userJson.email) {
      throw new GoogleOAuthError(
        'Unable to verify connected Google account identity.',
        'OAUTH_USERINFO_FAILED',
        502,
        provider,
      );
    }

    const existing = await this.prisma.googleConnection.findUnique({
      where: {
        provider_googleSubjectId: {
          provider,
          googleSubjectId: userJson.sub,
        },
      },
    });

    let previousRefreshToken: string | null = null;
    if (existing && existing.encryptedTokens !== 'REVOKED') {
      try {
        const decrypted = decryptSecret(
          existing.encryptedTokens,
          this.env.ENCRYPTION_MASTER_KEY,
          `${provider}:${userJson.sub}`,
          this.env.ENCRYPTION_PREVIOUS_MASTER_KEY,
        );
        previousRefreshToken = (JSON.parse(decrypted.plaintext) as StoredGoogleTokens).refreshToken;
      } catch {
        previousRefreshToken = null;
      }
    }

    const defaultScopes =
      pending.requestedScopes ??
      (provider === 'ADMOB'
        ? ADMOB_SCOPES[pending.scopeTier ?? 'READ_ONLY']
        : provider === 'GA4'
          ? GA4_SCOPES
          : PLAY_SCOPES);

    const grantedScopes = (tokenJson.scope ?? defaultScopes.join(' '))
      .split(/\s+/)
      .filter(Boolean);

    const requiredScope = REQUIRED_PRIMARY_SCOPE[provider];
    if (!grantedScopes.includes(requiredScope)) {
      throw new GoogleOAuthError(
        `Required Google permission (${requiredScope.split('/').pop()}) was not granted during consent. Please approve the requested API access and retry.`,
        'OAUTH_REQUIRED_SCOPES_MISSING',
        400,
        provider,
      );
    }

    const payload: StoredGoogleTokens = {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token ?? previousRefreshToken,
      tokenType: tokenJson.token_type ?? 'Bearer',
      scope: grantedScopes.join(' '),
    };

    const encryptedTokens = encryptSecret(
      JSON.stringify(payload),
      this.env.ENCRYPTION_MASTER_KEY,
      this.env.ENCRYPTION_KEY_VERSION,
      `${provider}:${userJson.sub}`,
    );

    const tokenExpiresAt = tokenJson.expires_in
      ? new Date(Date.now() + tokenJson.expires_in * 1000)
      : null;

    const saved = await this.prisma.googleConnection.upsert({
      where: {
        provider_googleSubjectId: {
          provider,
          googleSubjectId: userJson.sub,
        },
      },
      update: {
        googleAccountEmail: userJson.email,
        grantedScopes,
        status: 'CONNECTED',
        encryptedTokens,
        encryptionKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
        tokenExpiresAt,
        lastVerifiedAt: new Date(),
        lastErrorCode: null,
        lastErrorMessage: null,
        connectedByUserId: pending.actorUserId,
      },
      create: {
        provider,
        googleAccountEmail: userJson.email,
        googleSubjectId: userJson.sub,
        grantedScopes,
        status: 'CONNECTED',
        encryptedTokens,
        encryptionKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
        tokenExpiresAt,
        lastVerifiedAt: new Date(),
        connectedByUserId: pending.actorUserId,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: pending.actorUserId,
      actorEmail: pending.actorEmail,
      action: `GOOGLE_${provider}_CONNECTED`,
      resourceType: 'GoogleConnection',
      resourceId: saved.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      status: 'SUCCESS',
      newState: {
        provider,
        googleAccountEmail: userJson.email,
        grantedScopes,
      },
    });

    return {
      provider,
      connectionId: saved.id,
      googleAccountEmail: userJson.email,
      grantedScopes,
      actorUserId: pending.actorUserId,
      actorEmail: pending.actorEmail,
    };
  }

  async handleAdMobOAuthCallback(params: {
    code?: string;
    state?: string;
    error?: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    return this.handleOAuthCallback(params);
  }

  async getValidAccessToken(connectionId: string): Promise<{
    accessToken: string;
    connection: {
      id: string;
      googleAccountEmail: string;
      grantedScopes: string[];
      status: string;
    };
  }> {
    const conn = await this.prisma.googleConnection.findUnique({ where: { id: connectionId } });
    if (!conn || conn.status === 'REVOKED' || conn.encryptedTokens === 'REVOKED') {
      throw new GoogleOAuthError('Google connection is disconnected or revoked.', 'CONNECTION_REVOKED', 401);
    }

    const aad = `${conn.provider}:${conn.googleSubjectId}`;
    const decrypted = decryptSecret(conn.encryptedTokens, this.env.ENCRYPTION_MASTER_KEY, aad);
    const tokens = JSON.parse(decrypted.plaintext) as StoredGoogleTokens;

    const needsRefresh =
      !conn.tokenExpiresAt || conn.tokenExpiresAt.getTime() - Date.now() <= 120_000;

    if (!needsRefresh) {
      return {
        accessToken: tokens.accessToken,
        connection: {
          id: conn.id,
          googleAccountEmail: conn.googleAccountEmail,
          grantedScopes: conn.grantedScopes,
          status: conn.status,
        },
      };
    }

    if (!tokens.refreshToken) {
      await this.prisma.googleConnection.update({
        where: { id: conn.id },
        data: {
          status: 'EXPIRED',
          lastErrorCode: 'NO_REFRESH_TOKEN',
          lastErrorMessage: 'Access token expired and no refresh token is stored. Reauthorization required.',
        },
      });
      throw new GoogleOAuthError(
        'Access token expired and no refresh token is available. Reauthorize Google AdMob.',
        'TOKEN_EXPIRED',
        401,
      );
    }

    const creds = this.assertConfigured(conn.provider);

    const lockKey = `ess_pub:token_refresh:${conn.id}`;
    let lockAcquired = true;
    if (this.redis && this.redis.status === 'ready') {
      const res = await this.redis.set(lockKey, '1', 'PX', 15000, 'NX');
      lockAcquired = res === 'OK';
    }

    if (!lockAcquired) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const reloaded = await this.prisma.googleConnection.findUniqueOrThrow({
        where: { id: conn.id },
      });
      const reloadedTokens = JSON.parse(
        decryptSecret(
          reloaded.encryptedTokens,
          this.env.ENCRYPTION_MASTER_KEY,
          aad,
          this.env.ENCRYPTION_PREVIOUS_MASTER_KEY,
        ).plaintext,
      ) as StoredGoogleTokens;
      return {
        accessToken: reloadedTokens.accessToken,
        connection: {
          id: reloaded.id,
          googleAccountEmail: reloaded.googleAccountEmail,
          grantedScopes: reloaded.grantedScopes,
          status: reloaded.status,
        },
      };
    }

    try {
      const refreshRes = await this.fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          refresh_token: tokens.refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
      });

      const refreshJson = (await refreshRes.json()) as {
        access_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
        error_description?: string;
      };

      if (!refreshRes.ok || !refreshJson.access_token) {
        const errCode = refreshJson.error || 'REFRESH_FAILED';
        await this.prisma.googleConnection.update({
          where: { id: conn.id },
          data: {
            status: errCode === 'invalid_grant' ? 'EXPIRED' : 'ERROR',
            lastErrorCode: errCode,
            lastErrorMessage: refreshJson.error_description || 'Google rejected refresh token.',
          },
        });
        throw new GoogleOAuthError(
          `Google OAuth token refresh failed (${errCode}). Reauthorize your account.`,
          'TOKEN_REFRESH_FAILED',
          401,
        );
      }

      const nextScopes = refreshJson.scope
        ? refreshJson.scope.split(/\s+/).filter(Boolean)
        : conn.grantedScopes;

      const updatedTokens: StoredGoogleTokens = {
        accessToken: refreshJson.access_token,
        refreshToken: tokens.refreshToken,
        tokenType: tokens.tokenType,
        scope: nextScopes.join(' '),
      };

      const encrypted = encryptSecret(
        JSON.stringify(updatedTokens),
        this.env.ENCRYPTION_MASTER_KEY,
        this.env.ENCRYPTION_KEY_VERSION,
        aad,
      );

      await this.prisma.googleConnection.update({
        where: { id: conn.id },
        data: {
          status: 'CONNECTED',
          grantedScopes: nextScopes,
          encryptedTokens: encrypted,
          encryptionKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
          tokenExpiresAt: refreshJson.expires_in
            ? new Date(Date.now() + refreshJson.expires_in * 1000)
            : conn.tokenExpiresAt,
          lastVerifiedAt: new Date(),
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });

      return {
        accessToken: updatedTokens.accessToken,
        connection: {
          id: conn.id,
          googleAccountEmail: conn.googleAccountEmail,
          grantedScopes: nextScopes,
          status: 'CONNECTED',
        },
      };
    } finally {
      if (this.redis && this.redis.status === 'ready') {
        await this.redis.del(lockKey);
      }
    }
  }

  async disconnectConnection(
    connectionId: string,
    actor: { userId: string; email: string; ipAddress?: string; userAgent?: string },
  ) {
    const conn = await this.prisma.googleConnection.findUnique({ where: { id: connectionId } });
    if (!conn) {
      return null;
    }

    if (conn.encryptedTokens !== 'REVOKED') {
      try {
        const aad = `${conn.provider}:${conn.googleSubjectId}`;
        const tokens = JSON.parse(
          decryptSecret(conn.encryptedTokens, this.env.ENCRYPTION_MASTER_KEY, aad).plaintext,
        ) as StoredGoogleTokens;
        const revokeToken = tokens.refreshToken || tokens.accessToken;
        if (revokeToken) {
          await this.fetchFn('https://oauth2.googleapis.com/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: revokeToken }).toString(),
          });
        }
      } catch {
        // Proceed with local disconnect even if remote revoke fails
      }
    }

    const updated = await this.prisma.googleConnection.update({
      where: { id: conn.id },
      data: {
        status: 'REVOKED',
        encryptedTokens: 'REVOKED',
        tokenExpiresAt: null,
        lastErrorCode: null,
        lastErrorMessage: 'Disconnected by administrator',
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: `GOOGLE_${conn.provider}_DISCONNECTED`,
      resourceType: 'GoogleConnection',
      resourceId: conn.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { status: conn.status, googleAccountEmail: conn.googleAccountEmail },
      newState: { status: 'REVOKED' },
    });

    return updated;
  }
}
