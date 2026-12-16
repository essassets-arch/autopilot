import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import sensible from '@fastify/sensible';
import type { Redis } from 'ioredis';
import type { PrismaClient } from './generated/prisma/client.js';
import type { AppEnv } from './config/env.js';
import { buildLoggerOptions } from './config/logger.js';
import { checkRedisHealth } from './config/redis.js';
import { AuthService } from './core/auth/auth.service.js';
import { MfaService } from './core/auth/mfa.service.js';
import { buildAuthGuards } from './core/auth/auth.middleware.js';
import { RateLimitService, type RateLimitOverrides } from './core/auth/rate-limiter.service.js';
import { registerAuthRoutes } from './core/auth/auth.routes.js';
import { CoreGamesService } from './core/games/games.service.js';
import { registerCoreGamesRoutes } from './core/games/games.routes.js';
import { registerPublisherOverviewRoutes } from './publisher/overview/overview.routes.js';
import { registerPublisherGamesRoutes } from './publisher/games/publisher-games.routes.js';
import { registerPublisherAdminRoutes } from './publisher/audit/audit.routes.js';
import { GoogleOAuthService, type FetchLike } from './publisher/google-auth/google-oauth.service.js';
import { registerGoogleAuthRoutes } from './publisher/google-auth/google-auth.routes.js';
import { AdMobApiClient } from './publisher/admob/admob-api.client.js';
import { AdMobService } from './publisher/admob/admob.service.js';
import { registerAdMobRoutes } from './publisher/admob/admob.routes.js';
import { AdControlsService } from './publisher/ad-controls/ad-controls.service.js';
import { registerAdControlsRoutes } from './publisher/ad-controls/ad-controls.routes.js';
import { RemoteConfigService } from './publisher/remote-config/remote-config.service.js';
import { registerRemoteConfigRoutes } from './publisher/remote-config/remote-config.routes.js';
import { registerSdkPublisherRoutes } from './publisher/remote-config/sdk.routes.js';
import { AdMobSsvService } from './publisher/rewards/ssv.service.js';
import { AdMobReportingClient, Ga4AnalyticsClient } from './publisher/analytics/analytics-clients.js';
import { AnalyticsService } from './publisher/analytics/analytics.service.js';
import { ScheduledReportsService } from './publisher/analytics/scheduled-reports.service.js';
import { registerAnalyticsRoutes } from './publisher/analytics/analytics.routes.js';
import { GooglePlayApiClient } from './publisher/google-play/play-api.client.js';
import { GooglePlayService } from './publisher/google-play/play.service.js';
import { AabGatesService } from './publisher/google-play/aab-gates.service.js';
import { registerPlayRoutes } from './publisher/google-play/play.routes.js';
import { LiveOpsService } from './publisher/live-ops/live-ops.service.js';
import { registerLiveOpsRoutes } from './publisher/live-ops/live-ops.routes.js';
import { PlayersService } from './publisher/players/players.service.js';
import { registerPlayersRoutes } from './publisher/players/players.routes.js';
import { SafetyService } from './publisher/safety/safety.service.js';
import { registerSafetyRoutes } from './publisher/safety/safety.routes.js';
import { UnityAdsApiClient } from './publisher/unity-ads/unity-ads-api.client.js';
import { UnityAdsService } from './publisher/unity-ads/unity-ads.service.js';
import { registerUnityAdsRoutes } from './publisher/unity-ads/unity-ads.routes.js';
import { AlertsService } from './publisher/alerts/alerts.service.js';
import { registerAlertsRoutes } from './publisher/alerts/alerts.routes.js';
import { BackgroundSchedulerService } from './publisher/scheduler/background-scheduler.service.js';

export interface BuildAppDeps {
  prisma: PrismaClient;
  redis: Redis;
  env: AppEnv;
  fetchFn?: FetchLike;
  rateLimitOverrides?: RateLimitOverrides;
}

export async function buildApp(deps: BuildAppDeps): Promise<FastifyInstance> {
  const { prisma, redis, env } = deps;

  const app = Fastify({
    logger: buildLoggerOptions(env),
    trustProxy:
      env.TRUST_PROXY_HOPS > 0
        ? (_address: string, hop: number) => hop <= env.TRUST_PROXY_HOPS
        : false,
    bodyLimit: 1_048_576,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-csrf-token', 'x-ess-sdk-key'],
  });

  await app.register(cookie);
  await app.register(sensible);

  app.setErrorHandler((error, request, reply) => {
    const prismaErrorCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : null;

    if (prismaErrorCode === 'P2002') {
      return reply.code(409).send({
        code: 'CONFLICT',
        message: 'A record with that unique identifier already exists.',
      });
    }

    const statusCode =
      error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled API error');
      return reply.code(500).send({
        code: 'INTERNAL_ERROR',
        message: 'An internal server error occurred.',
      });
    }

    const msg = error instanceof Error ? error.message : 'Request error';
    return reply.code(statusCode).send({
      code: 'REQUEST_ERROR',
      message: msg,
    });
  });

  app.get('/health', async (_request, reply) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const redisHealth = await checkRedisHealth(redis);
    const status = dbOk ? 'ok' : 'degraded';
    return reply.code(dbOk ? 200 : 503).send({
      status,
      service: 'ess-publisher-api',
      postgres: dbOk,
      redis: redisHealth.healthy,
      timestamp: new Date().toISOString(),
    });
  });

  const authService = new AuthService(prisma, env, redis);
  const mfaService = new MfaService(prisma, env, redis);
  const rateLimiter = new RateLimitService(
    redis,
    env.NODE_ENV === 'test',
    deps.rateLimitOverrides,
  );
  const guards = buildAuthGuards(prisma, env, authService);

  app.addHook('onRequest', async (request, reply) => {
    const rawUrl = request.url.split('?')[0] ?? request.url;
    if (request.method === 'OPTIONS' || rawUrl === '/health') {
      return;
    }
    if (rawUrl === '/api/v1/auth/login' || rawUrl === '/api/v1/auth/login/mfa') {
      return;
    }

    let limitRes;
    if (
      rawUrl === '/api/v1/auth/csrf' ||
      rawUrl === '/api/v1/publisher/google-auth/callback'
    ) {
      limitRes = await rateLimiter.consumeBucket('publicAuth', request.ip);
    } else if (rawUrl.startsWith('/api/v1/sdk/ssv/')) {
      limitRes = await rateLimiter.consumeBucket('ssv', `${request.ip}:ssv`);
    } else if (rawUrl.startsWith('/api/v1/sdk/games/')) {
      const seg = rawUrl.split('/')[5] ?? 'unknown';
      limitRes = await rateLimiter.consumeBucket('sdk', `${request.ip}:${seg}`);
    } else if (rawUrl.startsWith('/api/v1/')) {
      const isRead = request.method === 'GET' || request.method === 'HEAD';
      limitRes = await rateLimiter.consumeBucket(isRead ? 'apiRead' : 'apiMutation', request.ip);
    } else {
      return;
    }

    if (typeof limitRes.remainingPoints === 'number') {
      reply.header('X-RateLimit-Remaining', String(limitRes.remainingPoints));
    }

    if (!limitRes.allowed) {
      reply.header('Retry-After', String(limitRes.retryAfterSeconds));
      return reply.code(429).send({
        code: 'RATE_LIMITED',
        message: `Rate limit exceeded. Retry after ${limitRes.retryAfterSeconds} seconds.`,
      });
    }
  });
  const gamesService = new CoreGamesService(prisma);
  const oauthService = new GoogleOAuthService(prisma, redis, env, deps.fetchFn);
  const adMobClient = new AdMobApiClient(deps.fetchFn);
  const adMobService = new AdMobService(prisma, oauthService, adMobClient);
  const adControlsService = new AdControlsService(prisma);
  const remoteConfigService = new RemoteConfigService(prisma, env);
  const ssvService = new AdMobSsvService(prisma, redis, deps.fetchFn);
  const unityAdsService = new UnityAdsService(
    prisma,
    env,
    new UnityAdsApiClient(deps.fetchFn),
  );
  const analyticsService = new AnalyticsService(
    prisma,
    oauthService,
    new AdMobReportingClient(deps.fetchFn),
    new Ga4AnalyticsClient(deps.fetchFn),
    unityAdsService,
  );
  const scheduledReportsService = new ScheduledReportsService(prisma, analyticsService);
  const playService = new GooglePlayService(
    prisma,
    oauthService,
    new GooglePlayApiClient(deps.fetchFn),
  );
  const aabGatesService = new AabGatesService(prisma);
  const liveOpsService = new LiveOpsService(prisma);
  const playersService = new PlayersService(prisma);
  const safetyService = new SafetyService(prisma);
  const alertsService = new AlertsService(prisma);
  const scheduler = new BackgroundSchedulerService({
    prisma,
    redis,
    env,
    adMobService,
    analyticsService,
    playService,
    alertsService,
    scheduledReportsService,
    logger: app.log,
  });

  await registerAuthRoutes(app, { env, authService, mfaService, rateLimiter, guards });
  await registerCoreGamesRoutes(app, { gamesService, guards });
  await registerPublisherOverviewRoutes(app, { prisma, redis, guards, scheduler });
  await registerPublisherGamesRoutes(app, { prisma, gamesService, guards });
  await registerPublisherAdminRoutes(app, { prisma, guards });
  await registerGoogleAuthRoutes(app, { env, authService, oauthService, adMobService, guards });
  await registerAdMobRoutes(app, { prisma, adMobService, guards });
  await registerAdControlsRoutes(app, { adControlsService, guards });
  await registerRemoteConfigRoutes(app, { remoteConfigService, guards });
  await registerSdkPublisherRoutes(app, {
    remoteConfigService,
    ssvService,
    liveOpsService,
    playersService,
    safetyService,
  });
  await registerAnalyticsRoutes(app, { analyticsService, scheduledReportsService, guards });
  await registerPlayRoutes(app, { playService, aabGatesService, guards });
  await registerLiveOpsRoutes(app, { liveOpsService, guards });
  await registerPlayersRoutes(app, { playersService, guards });
  await registerSafetyRoutes(app, { safetyService, guards });
  await registerUnityAdsRoutes(app, { unityAdsService, guards });
  await registerAlertsRoutes(app, { alertsService, guards });

  scheduler.start();
  app.addHook('onClose', async () => {
    scheduler.stop();
  });

  return app;
}
