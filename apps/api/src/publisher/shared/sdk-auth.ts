import type { Game, PrismaClient } from '../../generated/prisma/client.js';
import { sha256Hex, timingSafeEqualStrings } from '../../core/secrets/crypto.service.js';

export class SdkAuthError extends Error {
  constructor(
    public readonly code: 'UNAUTHORIZED' | 'GAME_INACTIVE',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'SdkAuthError';
  }
}

/**
 * Verifies a registered active game's `x-ess-sdk-key` header using SHA-256 + timing-safe comparison.
 * Always emits a uniform 401 on missing/invalid keys to prevent unauthenticated `gameKey` enumeration.
 */
export async function authenticateSdkGame(
  prisma: PrismaClient,
  gameKey: string,
  sdkKeyHeader: string | undefined,
): Promise<Game> {
  const game = await prisma.game.findUnique({ where: { gameKey } });
  if (!game || !sdkKeyHeader || !game.sdkClientKeyHash) {
    throw new SdkAuthError('UNAUTHORIZED', 401, 'Invalid or missing SDK client key.');
  }
  const providedHash = sha256Hex(sdkKeyHeader);
  if (!timingSafeEqualStrings(providedHash, game.sdkClientKeyHash)) {
    throw new SdkAuthError('UNAUTHORIZED', 401, 'Invalid SDK client key.');
  }
  if (game.status !== 'ACTIVE') {
    throw new SdkAuthError(
      'GAME_INACTIVE',
      403,
      'This game is not active and cannot access runtime SDK endpoints.',
    );
  }
  return game;
}
