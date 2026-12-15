import type { FastifyInstance, FastifyReply } from 'fastify';
import { SdkConfigAckSchema, SdkVerifyRewardSchema } from '@ess/shared';
import type { AdMobSsvService } from '../rewards/ssv.service.js';
import { SsvVerificationError } from '../rewards/ssv.service.js';
import { RemoteConfigError, RemoteConfigService } from './remote-config.service.js';

function handleSdkError(err: unknown, reply: FastifyReply) {
  if (err instanceof RemoteConfigError || err instanceof SsvVerificationError) {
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
  },
): Promise<void> {
  const { remoteConfigService, ssvService } = deps;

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
}
