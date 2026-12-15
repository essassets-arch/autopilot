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
