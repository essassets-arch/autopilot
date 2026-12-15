import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { sha256Hex, timingSafeEqualStrings } from '../../core/secrets/crypto.service.js';
import type { FetchLike } from '../google-auth/google-oauth.service.js';

export const ADMOB_SSV_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
const REDIS_SSV_KEYS_KEY = 'ess:admob:ssv:verifier_keys';
const KEYS_TTL_SECONDS = 6 * 3600;

export interface GoogleVerifierKey {
  keyId: number | string;
  pem: string;
  base64?: string;
}

export class SsvVerificationError extends Error {
  constructor(
    public readonly code:
      | 'VALIDATION_ERROR'
      | 'KEY_NOT_FOUND'
      | 'INVALID_SIGNATURE'
      | 'GAME_NOT_RESOLVED'
      | 'NOT_FOUND'
      | 'UNAUTHORIZED',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'SsvVerificationError';
  }
}

export function extractSignedMessageAndSignature(rawQuery: string): {
  messageToVerify: string;
  signatureBase64Url: string;
  keyId: string;
  params: URLSearchParams;
} {
  const trimmed = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  const ampSigIdx = trimmed.indexOf('&signature=');
  const startSigIdx = trimmed.startsWith('signature=') ? 0 : -1;
  const sigStart = ampSigIdx >= 0 ? ampSigIdx + 1 : startSigIdx;

  if (sigStart < 0) {
    throw new SsvVerificationError(
      'VALIDATION_ERROR',
      400,
      'Missing required signature parameter in AdMob SSV callback.',
    );
  }

  // Exact Google AdMob spec: signed data is the entire raw query substring immediately preceding `&signature=`
  const messageToVerify = ampSigIdx >= 0 ? trimmed.slice(0, ampSigIdx) : '';
  if (!messageToVerify) {
    throw new SsvVerificationError(
      'VALIDATION_ERROR',
      400,
      'Signed SSV message payload preceding signature is empty.',
    );
  }

  const params = new URLSearchParams(trimmed);
  const signature = params.get('signature');
  const keyId = params.get('key_id');
  if (!signature || !keyId) {
    throw new SsvVerificationError(
      'VALIDATION_ERROR',
      400,
      'Both signature and key_id query parameters are required.',
    );
  }

  return {
    messageToVerify,
    signatureBase64Url: signature,
    keyId,
    params,
  };
}

export function verifyEcdsaSha256Signature(
  message: string,
  signatureBase64Url: string,
  publicKeyPem: string,
): boolean {
  try {
    const sigBytes = Buffer.from(signatureBase64Url, 'base64url');
    const verifier = crypto.createVerify('SHA256');
    verifier.update(message, 'utf8');
    verifier.end();
    return verifier.verify(publicKeyPem, sigBytes);
  } catch {
    return false;
  }
}

export class AdMobSsvService {
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    fetchFn?: FetchLike,
  ) {
    this.fetchImpl = fetchFn ?? fetch;
  }

  async getVerifierKeys(forceRefresh = false): Promise<GoogleVerifierKey[]> {
    if (!forceRefresh) {
      try {
        const cached = await this.redis.get(REDIS_SSV_KEYS_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as { keys?: GoogleVerifierKey[] };
          if (Array.isArray(parsed.keys) && parsed.keys.length > 0) {
            return parsed.keys;
          }
        }
      } catch {
        // Fallback cleanly to live fetch when cache unavailable
      }
    }

    const res = await this.fetchImpl(ADMOB_SSV_KEYS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch AdMob SSV verifier keys (${res.status})`);
    }
    const payload = (await res.json()) as { keys?: GoogleVerifierKey[] };
    const keys = Array.isArray(payload.keys) ? payload.keys : [];
    if (keys.length > 0) {
      await this.redis
        .set(REDIS_SSV_KEYS_KEY, JSON.stringify({ keys }), 'EX', KEYS_TTL_SECONDS)
        .catch(() => undefined);
    }
    return keys;
  }

  async handleSsvCallback(rawUrl: string, ipAddress?: string) {
    const qIdx = rawUrl.indexOf('?');
    if (qIdx < 0) {
      throw new SsvVerificationError('VALIDATION_ERROR', 400, 'Missing SSV query parameters.');
    }
    const rawQuery = rawUrl.slice(qIdx + 1);
    const { messageToVerify, signatureBase64Url, keyId, params } =
      extractSignedMessageAndSignature(rawQuery);

    let keys = await this.getVerifierKeys(false);
    let matchedKey = keys.find((k) => String(k.keyId) === keyId);
    if (!matchedKey) {
      keys = await this.getVerifierKeys(true);
      matchedKey = keys.find((k) => String(k.keyId) === keyId);
    }

    if (!matchedKey || !matchedKey.pem) {
      await recordAuditEvent(this.prisma, {
        actorEmail: 'admob-ssv',
        action: 'ADMOB_SSV_REJECTED',
        resourceType: 'RewardTransaction',
        ipAddress,
        status: 'FAILED',
        metadata: { reason: 'KEY_NOT_FOUND', keyId },
      });
      throw new SsvVerificationError(
        'KEY_NOT_FOUND',
        403,
        `Unrecognized AdMob verifier key_id: ${keyId}`,
      );
    }

    const signatureValid = verifyEcdsaSha256Signature(
      messageToVerify,
      signatureBase64Url,
      matchedKey.pem,
    );

    if (!signatureValid) {
      await recordAuditEvent(this.prisma, {
        actorEmail: 'admob-ssv',
        action: 'ADMOB_SSV_REJECTED',
        resourceType: 'RewardTransaction',
        ipAddress,
        status: 'FAILED',
        metadata: { reason: 'INVALID_SIGNATURE', keyId },
      });
      throw new SsvVerificationError(
        'INVALID_SIGNATURE',
        403,
        'AdMob SSV cryptographic signature verification failed.',
      );
    }

    const transactionId = params.get('transaction_id')?.trim();
    const rewardItem = params.get('reward_item')?.trim() || 'reward_unit';
    const rewardAmountRaw = params.get('reward_amount')?.trim();
    const adUnitId = params.get('ad_unit')?.trim();
    const playerId = params.get('user_id')?.trim() || 'anonymous';
    const customDataRaw = params.get('custom_data')?.trim();

    if (!transactionId || !rewardAmountRaw || !/^\d+$/.test(rewardAmountRaw)) {
      throw new SsvVerificationError(
        'VALIDATION_ERROR',
        400,
        'Valid transaction_id and integer reward_amount are required.',
      );
    }
    const amountUnits = BigInt(rewardAmountRaw);
    if (amountUnits <= 0n) {
      throw new SsvVerificationError(
        'VALIDATION_ERROR',
        400,
        'Reward amount must be greater than zero.',
      );
    }

    // Resolve ESS game strictly via AdMobAdUnit -> AdMobApp -> Game or custom_data JSON
    let resolvedGameId: string | null = null;
    if (adUnitId) {
      const unit = await this.prisma.adMobAdUnit.findFirst({
        where: {
          OR: [{ googleAdUnitId: adUnitId }, { resourceName: { endsWith: `/${adUnitId}` } }],
        },
        include: { adMobApp: { select: { gameId: true } } },
      });
      if (unit?.adMobApp.gameId) {
        resolvedGameId = unit.adMobApp.gameId;
      }
    }

    if (!resolvedGameId && customDataRaw) {
      try {
        const parsedCustom = JSON.parse(customDataRaw) as {
          gameId?: string;
          gameKey?: string;
        };
        if (parsedCustom.gameId) {
          const g = await this.prisma.game.findUnique({
            where: { id: parsedCustom.gameId },
            select: { id: true },
          });
          resolvedGameId = g?.id ?? null;
        } else if (parsedCustom.gameKey) {
          const g = await this.prisma.game.findUnique({
            where: { gameKey: parsedCustom.gameKey },
            select: { id: true },
          });
          resolvedGameId = g?.id ?? null;
        }
      } catch {
        // Ignore non-JSON custom_data
      }
    }

    if (!resolvedGameId) {
      throw new SsvVerificationError(
        'GAME_NOT_RESOLVED',
        400,
        'Unable to map AdMob SSV callback to a registered ESS game.',
      );
    }

    // Replay-safe idempotent transaction storage
    const existing = await this.prisma.rewardTransaction.findUnique({
      where: { externalTxId: transactionId },
    });
    if (existing) {
      return {
        ok: true,
        alreadyProcessed: true,
        transactionId: existing.externalTxId,
        gameId: existing.gameId,
        playerId: existing.playerId,
        currencyType: existing.currencyType,
        amountUnits: existing.amountUnits.toString(),
        status: existing.status,
      };
    }

    const now = new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      const record = await tx.rewardTransaction.create({
        data: {
          gameId: resolvedGameId,
          playerId,
          idempotencyKey: `ssv:${transactionId}`,
          externalTxId: transactionId,
          source: 'ADMOB_SSV',
          currencyType: rewardItem.slice(0, 48),
          amountUnits,
          status: 'VERIFIED',
          verifiedAt: now,
          metadata: {
            adUnitId: adUnitId ?? null,
            adNetwork: params.get('ad_network') ?? null,
            timestamp: params.get('timestamp') ?? null,
            keyId,
          } as Prisma.InputJsonValue,
        },
      });

      await recordAuditEvent(tx, {
        actorEmail: 'admob-ssv',
        action: 'ADMOB_SSV_VERIFIED',
        resourceType: 'RewardTransaction',
        resourceId: record.id,
        gameId: resolvedGameId,
        ipAddress,
        status: 'SUCCESS',
        newState: {
          externalTxId: transactionId,
          playerId,
          currencyType: record.currencyType,
          amountUnits: amountUnits.toString(),
        },
      });

      return record;
    });

    return {
      ok: true,
      alreadyProcessed: false,
      transactionId: created.externalTxId,
      gameId: created.gameId,
      playerId: created.playerId,
      currencyType: created.currencyType,
      amountUnits: created.amountUnits.toString(),
      status: created.status,
    };
  }

  async checkRewardForSdk(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    transactionId: string,
    playerId?: string,
  ) {
    const game = await this.prisma.game.findUnique({ where: { gameKey } });
    if (!game) {
      throw new SsvVerificationError('NOT_FOUND', 404, 'Unknown gameKey.');
    }
    if (!sdkKeyHeader || !game.sdkClientKeyHash) {
      throw new SsvVerificationError('UNAUTHORIZED', 401, 'Invalid or missing SDK client key.');
    }
    if (!timingSafeEqualStrings(sha256Hex(sdkKeyHeader), game.sdkClientKeyHash)) {
      throw new SsvVerificationError('UNAUTHORIZED', 401, 'Invalid SDK client key.');
    }

    const tx = await this.prisma.rewardTransaction.findFirst({
      where: {
        gameId: game.id,
        OR: [{ externalTxId: transactionId }, { idempotencyKey: transactionId }],
        ...(playerId ? { playerId } : {}),
      },
    });

    if (!tx) {
      return {
        verified: false,
        transactionId,
        status: 'NOT_FOUND',
        currencyType: null,
        amountUnits: null,
        verifiedAt: null,
      };
    }

    return {
      verified: tx.status === 'VERIFIED' || tx.status === 'CREDITED',
      transactionId: tx.externalTxId ?? tx.idempotencyKey,
      status: tx.status,
      currencyType: tx.currencyType,
      amountUnits: tx.amountUnits.toString(),
      verifiedAt: tx.verifiedAt?.toISOString() ?? null,
    };
  }
}
