import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  SdkBanCheckSchema,
  SdkChatReportSchema,
  SdkConfigAckSchema,
  SdkPlayerSyncSchema,
  SdkPodHeartbeatSchema,
  SdkSyncTablesSchema,
  SdkTelemetryEventSchema,
  SdkVerifyRewardSchema,
} from '@ess/shared';
import type { LiveOpsService } from '../live-ops/live-ops.service.js';
import type { PlayersService } from '../players/players.service.js';
import type { AdMobSsvService } from '../rewards/ssv.service.js';
import { SsvVerificationError } from '../rewards/ssv.service.js';
import type { SafetyService } from '../safety/safety.service.js';
import { SdkAuthError } from '../shared/sdk-auth.js';
import { RemoteConfigError, RemoteConfigService } from './remote-config.service.js';

function handleSdkError(err: unknown, reply: FastifyReply) {
  if (
    err instanceof RemoteConfigError ||
    err instanceof SsvVerificationError ||
    err instanceof SdkAuthError
  ) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
    });
  }
  throw err;
}

export async function registerSdkPublisherRoutes(
  app: FastifyInstance,
  deps: {
    remoteConfigService: RemoteConfigService;
    ssvService: AdMobSsvService;
    liveOpsService: LiveOpsService;
    playersService: PlayersService;
    safetyService: SafetyService;
  },
): Promise<void> {
  const {
    remoteConfigService,
    ssvService,
    liveOpsService,
    playersService,
    safetyService,
  } = deps;

  app.get('/api/v1/sdk/games/:gameKey/config', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    try {
      return await remoteConfigService.getPublishedConfigForSdk(gameKey, sdkKey);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.get('/api/v1/sdk/games/:gameKey/bootstrap', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    try {
      return await remoteConfigService.getPublishedConfigForSdk(gameKey, sdkKey);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/config/ack', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;

    const parsed = SdkConfigAckSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid configuration acknowledgement payload.',
        details: parsed.error.flatten(),
      });
    }

    try {
      return await remoteConfigService.recordSdkConfigAck(
        gameKey,
        sdkKey,
        parsed.data,
        request.ip,
      );
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/rewards/verify', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;

    const parsed = SdkVerifyRewardSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid reward verification request.',
        details: parsed.error.flatten(),
      });
    }

    try {
      return await ssvService.checkRewardForSdk(
        gameKey,
        sdkKey,
        parsed.data.transactionId,
        parsed.data.playerId,
      );
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  // Google AdMob Server-Side Verification (SSV) GET callback endpoint
  app.get('/api/v1/sdk/ssv/admob', async (request, reply) => {
    try {
      const rawUrl = request.raw.url ?? request.url;
      return await ssvService.handleSsvCallback(rawUrl, request.ip);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/pods/heartbeat', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkPodHeartbeatSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid pod heartbeat payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return await liveOpsService.ingestPodHeartbeat(gameKey, sdkKey, parsed.data);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/tables/sync', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkSyncTablesSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid live tables sync payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return await liveOpsService.syncLiveTables(gameKey, sdkKey, parsed.data);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/telemetry/events', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkTelemetryEventSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid telemetry event payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return await liveOpsService.ingestTelemetry(gameKey, sdkKey, parsed.data);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/players/sync', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkPlayerSyncSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid player sync payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return await playersService.syncPlayerFromSdk(gameKey, sdkKey, parsed.data, request.ip);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/bans/check', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkBanCheckSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid ban check payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return await safetyService.checkBanForSdk(gameKey, sdkKey, parsed.data, request.ip);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });

  app.post('/api/v1/sdk/games/:gameKey/moderation/report', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const parsed = SdkChatReportSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid chat moderation report payload.',
        details: parsed.error.flatten(),
      });
    }
    try {
      const res = await safetyService.ingestChatReportFromSdk(gameKey, sdkKey, parsed.data);
      return reply.code(201).send(res);
    } catch (err) {
      return handleSdkError(err, reply);
    }
  });
}
