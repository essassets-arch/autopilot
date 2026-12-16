import path from 'node:path';
import { existsSync } from 'node:fs';
import dotenv from 'dotenv';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { ALL_PERMISSIONS, ESS_INTENSITY_DEFAULTS, SYSTEM_ROLES } from '@ess/shared';
import { PrismaClient } from '../src/generated/prisma/client.js';

const localEnv = path.resolve(process.cwd(), '.env');
const rootEnv = path.resolve(process.cwd(), '../../.env');
if (existsSync(localEnv)) {
  dotenv.config({ path: localEnv });
} else if (existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required for prisma seed');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Seeding RBAC permissions and system roles...');

  const permissionIdByKey = new Map<string, string>();
  for (const perm of ALL_PERMISSIONS) {
    const record = await prisma.permission.upsert({
      where: { key: perm.key },
      update: { module: perm.module, description: perm.description },
      create: { key: perm.key, module: perm.module, description: perm.description },
    });
    permissionIdByKey.set(perm.key, record.id);
  }

  let superAdminRoleId: string | null = null;

  for (const roleDef of SYSTEM_ROLES) {
    const role = await prisma.role.upsert({
      where: { key: roleDef.key },
      update: { name: roleDef.name, description: roleDef.description, isSystem: true },
      create: { key: roleDef.key, name: roleDef.name, description: roleDef.description, isSystem: true },
    });

    if (roleDef.key === 'SUPER_ADMIN') {
      superAdminRoleId = role.id;
    }

    const desiredPermissionIds = roleDef.permissions
      .map((key) => permissionIdByKey.get(key))
      .filter((id): id is string => Boolean(id));

    await prisma.rolePermission.deleteMany({
      where: {
        roleId: role.id,
        permissionId: { notIn: desiredPermissionIds },
      },
    });

    for (const permissionId of desiredPermissionIds) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  await prisma.globalAdPolicy.upsert({
    where: { singletonKey: 'GLOBAL' },
    update: {},
    create: {
      singletonKey: 'GLOBAL',
      adsEnabled: true,
      killSwitchActive: false,
      enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED', 'REWARDED_INTERSTITIAL', 'NATIVE', 'APP_OPEN'],
      maxAdsPerSession: ESS_INTENSITY_DEFAULTS.HIGH.sessionCap,
      minCooldownSeconds: 60,
      minGameplayIntervalRounds: ESS_INTENSITY_DEFAULTS.HIGH.interstitialIntervalRounds,
      blockedCountries: [],
      requireUmpConsent: true,
      childDirectedDefault: false,
      excludePremiumUsers: true,
    },
  });

  const defaultAlertRules = [
    {
      ruleKey: 'sys_admob_disconnected',
      name: 'Google AdMob Connection Disconnected',
      description: 'Triggers when a connected Google AdMob OAuth account becomes EXPIRED, REVOKED, or ERROR.',
      metricType: 'ADMOB_DISCONNECTED' as const,
      severity: 'CRITICAL' as const,
      thresholdNumeric: 1,
      lookbackHours: 24,
      cooldownMinutes: 120,
    },
    {
      ruleKey: 'sys_unity_sync_error',
      name: 'Unity Ads Sync Failure',
      description: 'Triggers when the latest Unity Ads Monetization v2 sync run fails or reports a connection error.',
      metricType: 'UNITY_ADS_SYNC_ERROR' as const,
      severity: 'HIGH' as const,
      thresholdNumeric: 1,
      lookbackHours: 24,
      cooldownMinutes: 180,
    },
    {
      ruleKey: 'sys_play_sync_error',
      name: 'Google Play Sync Error',
      description: 'Triggers when Google Play package sync jobs fail or end in PARTIAL reporting status.',
      metricType: 'PLAY_SYNC_ERROR' as const,
      severity: 'HIGH' as const,
      thresholdNumeric: 1,
      lookbackHours: 24,
      cooldownMinutes: 180,
    },
    {
      ruleKey: 'sys_sync_delayed_36h',
      name: 'Provider Revenue Sync Delayed (>36h)',
      description: 'Triggers when a connected ad network has no successful sync within 36 hours.',
      metricType: 'SYNC_DELAYED_HOURS' as const,
      severity: 'MEDIUM' as const,
      thresholdNumeric: 36,
      lookbackHours: 72,
      cooldownMinutes: 360,
    },
    {
      ruleKey: 'sys_config_ack_rejections',
      name: 'Unity SDK Remote Config Rejection',
      description: 'Triggers when runtime Unity builds report REJECTED_SIGNATURE or REJECTED_SCHEMA ACKs.',
      metricType: 'CONFIG_ACK_REJECTION_COUNT' as const,
      severity: 'HIGH' as const,
      thresholdNumeric: 1,
      lookbackHours: 24,
      cooldownMinutes: 60,
    },
    {
      ruleKey: 'sys_vitals_crash_spike',
      name: 'Android Vitals Crash Rate >= 1.5%',
      description: 'Triggers when Google Play Android Vitals crash rate reaches or exceeds 15,000 PPM (1.5%).',
      metricType: 'CRASH_RATE_PPM' as const,
      severity: 'CRITICAL' as const,
      thresholdNumeric: 15000,
      lookbackHours: 168,
      cooldownMinutes: 360,
    },
    {
      ruleKey: 'sys_vitals_anr_spike',
      name: 'Android Vitals ANR Rate >= 0.5%',
      description: 'Triggers when Google Play Android Vitals ANR rate reaches or exceeds 5,000 PPM (0.5%).',
      metricType: 'ANR_RATE_PPM' as const,
      severity: 'HIGH' as const,
      thresholdNumeric: 5000,
      lookbackHours: 168,
      cooldownMinutes: 360,
    },
    {
      ruleKey: 'sys_revenue_drop_50pct',
      name: 'Portfolio Ad Revenue Drop >= 50%',
      description: 'Triggers when latest full-day portfolio revenue drops 50%+ vs trailing 7-day daily average.',
      metricType: 'REVENUE_DROP_PCT' as const,
      severity: 'HIGH' as const,
      thresholdNumeric: 50,
      lookbackHours: 192,
      cooldownMinutes: 720,
    },
  ];

  for (const rule of defaultAlertRules) {
    await prisma.alertRule.upsert({
      where: { ruleKey: rule.ruleKey },
      update: {},
      create: {
        ruleKey: rule.ruleKey,
        name: rule.name,
        description: rule.description,
        metricType: rule.metricType,
        severity: rule.severity,
        thresholdNumeric: rule.thresholdNumeric,
        lookbackHours: rule.lookbackHours,
        cooldownMinutes: rule.cooldownMinutes,
        isEnabled: true,
        isSystem: true,
      },
    });
  }

  if (superAdminRoleId) {
    const existingSuperAdmins = await prisma.userRole.count({
      where: { roleId: superAdminRoleId },
    });

    if (existingSuperAdmins === 0) {
      const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
      const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'ESS Super Admin';
      const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

      if (!email || !password) {
        console.warn('Skipping bootstrap admin creation: BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD not set.');
      } else {
        const passwordHash = await argon2.hash(password, {
          type: argon2.argon2id,
          memoryCost: 65536,
          timeCost: 3,
          parallelism: 1,
        });
        const user = await prisma.user.create({
          data: {
            email,
            name,
            passwordHash,
            status: 'ACTIVE',
          },
        });
        await prisma.userRole.create({
          data: { userId: user.id, roleId: superAdminRoleId },
        });
        await prisma.auditLog.create({
          data: {
            actorUserId: user.id,
            actorEmail: user.email,
            action: 'BOOTSTRAP_SUPER_ADMIN_CREATED',
            resourceType: 'User',
            resourceId: user.id,
            status: 'SUCCESS',
            metadata: { seeded: true },
          },
        });
        console.log(`Created initial SUPER_ADMIN user: ${email}`);
      }
    }
  }

  await prisma.governancePolicy.upsert({
    where: { singletonKey: 'GOVERNANCE' },
    update: {},
    create: {
      singletonKey: 'GOVERNANCE',
      dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN',
      requireAdminMfa: false,
    },
  });

  console.log('Seed completed cleanly.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
