import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Redis } from 'ioredis';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AppEnv } from '../../config/env.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import {
  decryptSecret,
  encryptSecret,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualStrings,
} from '../secrets/crypto.service.js';
import {
  buildOtpAuthUri,
  generateBase32Secret,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  verifyTotpCode,
} from './totp.js';

const MFA_ISSUER = 'ESS Publisher Control Center';
const SETUP_TTL_MS = 10 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export class MfaServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'MfaServiceError';
  }
}

interface EphemeralTokenPayload {
  typ: 'mfa_setup' | 'mfa_login';
  userId: string;
  jti?: string;
  secretEnc?: string;
  exp: number;
}

export class MfaService {
  private readonly usedChallengeMemory = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: AppEnv,
    private readonly redis: Redis | null = null,
  ) {}

  private signToken(payload: EphemeralTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.env.SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  private verifyToken(
    token: string,
    expectedType: EphemeralTokenPayload['typ'],
  ): EphemeralTokenPayload | null {
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.env.SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    if (!timingSafeEqualStrings(sig, expectedSig)) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as EphemeralTokenPayload;
      if (parsed.typ !== expectedType || !parsed.userId || parsed.exp <= Date.now()) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  createLoginChallengeToken(userId: string): string {
    return this.signToken({
      typ: 'mfa_login',
      userId,
      jti: randomTokenHex(16),
      exp: Date.now() + CHALLENGE_TTL_MS,
    });
  }

  peekChallengeUserId(mfaChallengeToken: string): string | null {
    const payload = this.verifyToken(mfaChallengeToken, 'mfa_login');
    return payload?.userId ?? null;
  }

  private purgeExpiredMemoryJtis(): void {
    const now = Date.now();
    for (const [jti, exp] of this.usedChallengeMemory.entries()) {
      if (exp <= now) {
        this.usedChallengeMemory.delete(jti);
      }
    }
  }

  private async isChallengeUsed(jti: string): Promise<boolean> {
    this.purgeExpiredMemoryJtis();
    const memExp = this.usedChallengeMemory.get(jti);
    if (memExp && memExp > Date.now()) {
      return true;
    }
    if (this.redis && this.redis.status === 'ready') {
      try {
        const exists = await this.redis.get(`ess_pub:mfa_jti:${jti}`);
        return Boolean(exists);
      } catch {
        // Fallback cleanly to memory map when Redis read fails
      }
    }
    return false;
  }

  private async claimChallengeSingleUse(jti: string, expMs: number): Promise<boolean> {
    this.purgeExpiredMemoryJtis();
    const existing = this.usedChallengeMemory.get(jti);
    if (existing && existing > Date.now()) {
      return false;
    }

    const ttlMs = Math.max(5_000, expMs - Date.now());
    if (this.redis && this.redis.status === 'ready') {
      try {
        const res = await this.redis.set(`ess_pub:mfa_jti:${jti}`, '1', 'PX', ttlMs, 'NX');
        if (res !== 'OK') {
          return false;
        }
      } catch {
        // Fallback to process-local single-use tracking when Redis is unreachable
      }
    }
    this.usedChallengeMemory.set(jti, expMs);
    return true;
  }

  async getMfaStatus(userId: string) {
    const [user, policy] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          mfaEnabled: true,
          mfaEnrolledAt: true,
          mfaBackupCodesHashJson: true,
        },
      }),
      this.prisma.governancePolicy.findUnique({
        where: { singletonKey: 'GOVERNANCE' },
        select: { requireAdminMfa: true, dualOperatorMode: true },
      }),
    ]);
    if (!user) {
      throw new MfaServiceError('NOT_FOUND', 404, 'Administrator account not found.');
    }

    const hashes = Array.isArray(user.mfaBackupCodesHashJson) ? user.mfaBackupCodesHashJson : [];
    return {
      mfaEnabled: user.mfaEnabled,
      mfaEnrolledAt: user.mfaEnrolledAt?.toISOString() ?? null,
      backupCodesRemaining: hashes.length,
      policyRequireAdminMfa: policy?.requireAdminMfa ?? false,
      dualOperatorMode: policy?.dualOperatorMode ?? 'AUTO_WHEN_MULTI_ADMIN',
    };
  }

  async beginEnrollment(userId: string, email: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, mfaEnabled: true },
    });
    if (!user) {
      throw new MfaServiceError('NOT_FOUND', 404, 'Administrator account not found.');
    }
    if (user.mfaEnabled) {
      throw new MfaServiceError(
        'MFA_ALREADY_ENABLED',
        409,
        'Authenticator TOTP MFA is already enabled on this account.',
      );
    }

    const secretBase32 = generateBase32Secret(20);
    const secretEnc = encryptSecret(
      secretBase32,
      this.env.ENCRYPTION_MASTER_KEY,
      this.env.ENCRYPTION_KEY_VERSION,
      `user-mfa-setup:${userId}`,
    );
    const setupToken = this.signToken({
      typ: 'mfa_setup',
      userId,
      secretEnc,
      exp: Date.now() + SETUP_TTL_MS,
    });

    return {
      setupToken,
      secretBase32,
      issuer: MFA_ISSUER,
      accountEmail: user.email || email,
      otpAuthUri: buildOtpAuthUri({
        issuer: MFA_ISSUER,
        accountEmail: user.email || email,
        secretBase32,
      }),
    };
  }

  async confirmEnrollment(params: {
    userId: string;
    email: string;
    setupToken: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const payload = this.verifyToken(params.setupToken, 'mfa_setup');
    if (!payload || payload.userId !== params.userId || !payload.secretEnc) {
      throw new MfaServiceError(
        'INVALID_SETUP_TOKEN',
        400,
        'MFA enrollment session expired or is invalid. Generate a new setup key.',
      );
    }

    let secretBase32: string;
    try {
      secretBase32 = decryptSecret(
        payload.secretEnc,
        this.env.ENCRYPTION_MASTER_KEY,
        `user-mfa-setup:${params.userId}`,
        this.env.ENCRYPTION_PREVIOUS_MASTER_KEY,
      ).plaintext;
    } catch {
      throw new MfaServiceError('INVALID_SETUP_TOKEN', 400, 'Invalid MFA setup token.');
    }

    if (!verifyTotpCode(secretBase32, params.code, 1)) {
      throw new MfaServiceError(
        'INVALID_MFA_CODE',
        400,
        'Authenticator code did not match. Confirm your device clock is synchronized.',
      );
    }

    const recoveryCodes = generateRecoveryCodes(8);
    const backupHashes = recoveryCodes.map((rc) => sha256Hex(normalizeRecoveryCode(rc)));

    const encryptedSecret = encryptSecret(
      secretBase32,
      this.env.ENCRYPTION_MASTER_KEY,
      this.env.ENCRYPTION_KEY_VERSION,
      `user-mfa:${params.userId}`,
    );
    const now = new Date();

    await this.prisma.user.update({
      where: { id: params.userId },
      data: {
        mfaEnabled: true,
        mfaSecretEncrypted: encryptedSecret,
        mfaKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
        mfaBackupCodesHashJson: backupHashes,
        mfaEnrolledAt: now,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: params.userId,
      actorEmail: params.email,
      action: 'AUTH_MFA_ENABLED',
      resourceType: 'User',
      resourceId: params.userId,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      status: 'SUCCESS',
      metadata: { recoveryCodesIssued: recoveryCodes.length },
    });

    return {
      mfaEnabled: true,
      mfaEnrolledAt: now.toISOString(),
      recoveryCodes,
      backupCodesRemaining: recoveryCodes.length,
    };
  }

  async verifyCodeForUser(params: {
    userId: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ ok: boolean; email?: string; usedBackupCode: boolean }> {
    const user = await this.prisma.user.findUnique({
      where: { id: params.userId },
      select: {
        id: true,
        email: true,
        status: true,
        mfaEnabled: true,
        mfaSecretEncrypted: true,
        mfaBackupCodesHashJson: true,
      },
    });
    if (!user || user.status !== 'ACTIVE' || !user.mfaEnabled || !user.mfaSecretEncrypted) {
      return { ok: false, usedBackupCode: false };
    }

    const secretBase32 = decryptSecret(
      user.mfaSecretEncrypted,
      this.env.ENCRYPTION_MASTER_KEY,
      `user-mfa:${user.id}`,
      this.env.ENCRYPTION_PREVIOUS_MASTER_KEY,
    ).plaintext;

    if (verifyTotpCode(secretBase32, params.code, 1)) {
      return { ok: true, email: user.email, usedBackupCode: false };
    }

    const normalizedBackup = normalizeRecoveryCode(params.code);
    if (normalizedBackup.length >= 8) {
      const candidateHash = sha256Hex(normalizedBackup);
      const hashes = Array.isArray(user.mfaBackupCodesHashJson)
        ? user.mfaBackupCodesHashJson.filter((v): v is string => typeof v === 'string')
        : [];
      const matchIndex = hashes.findIndex((h) => timingSafeEqualStrings(h, candidateHash));
      if (matchIndex >= 0) {
        const remaining = [...hashes.slice(0, matchIndex), ...hashes.slice(matchIndex + 1)];
        await this.prisma.user.update({
          where: { id: user.id },
          data: { mfaBackupCodesHashJson: remaining },
        });
        await recordAuditEvent(this.prisma, {
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'AUTH_MFA_RECOVERY_CODE_USED',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
          status: 'SUCCESS',
          metadata: { backupCodesRemaining: remaining.length },
        });
        return { ok: true, email: user.email, usedBackupCode: true };
      }
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'AUTH_MFA_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      status: 'FAILED',
    });
    return { ok: false, email: user.email, usedBackupCode: false };
  }

  async verifyLoginChallenge(params: {
    mfaChallengeToken: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ ok: true; userId: string; email: string; usedBackupCode: boolean } | { ok: false }> {
    const payload = this.verifyToken(params.mfaChallengeToken, 'mfa_login');
    if (!payload || !payload.jti) {
      return { ok: false };
    }
    if (await this.isChallengeUsed(payload.jti)) {
      return { ok: false };
    }
    const verified = await this.verifyCodeForUser({
      userId: payload.userId,
      code: params.code,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    if (!verified.ok || !verified.email) {
      return { ok: false };
    }
    const claimed = await this.claimChallengeSingleUse(payload.jti, payload.exp);
    if (!claimed) {
      return { ok: false };
    }
    return {
      ok: true,
      userId: payload.userId,
      email: verified.email,
      usedBackupCode: verified.usedBackupCode,
    };
  }

  async disableMfa(params: {
    userId: string;
    email: string;
    password: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const user = await this.prisma.user.findUnique({
      where: { id: params.userId },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        mfaEnabled: true,
      },
    });
    if (!user) {
      throw new MfaServiceError('NOT_FOUND', 404, 'Administrator account not found.');
    }
    if (!user.mfaEnabled) {
      throw new MfaServiceError('MFA_NOT_ENABLED', 400, 'TOTP MFA is not currently enabled.');
    }

    const passwordOk = await argon2.verify(user.passwordHash, params.password);
    if (!passwordOk) {
      throw new MfaServiceError('INVALID_PASSWORD', 401, 'Current password is incorrect.');
    }

    const codeOk = await this.verifyCodeForUser({
      userId: params.userId,
      code: params.code,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    if (!codeOk.ok) {
      throw new MfaServiceError(
        'INVALID_MFA_CODE',
        401,
        'Enter a valid 6-digit authenticator code or recovery code.',
      );
    }

    await this.prisma.user.update({
      where: { id: params.userId },
      data: {
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaKeyVersion: null,
        mfaBackupCodesHashJson: [],
        mfaEnrolledAt: null,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: params.userId,
      actorEmail: params.email,
      action: 'AUTH_MFA_DISABLED',
      resourceType: 'User',
      resourceId: params.userId,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      status: 'SUCCESS',
    });

    return { mfaEnabled: false };
  }
}
