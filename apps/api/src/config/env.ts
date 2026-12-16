import path from 'node:path';
import { existsSync } from 'node:fs';
import dotenv from 'dotenv';
import { z } from 'zod';

const rootEnvPath = path.resolve(process.cwd(), '../../.env');
const localEnvPath = path.resolve(process.cwd(), '.env');
if (existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
} else if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  WEB_ORIGIN: z.string().url().default('http://127.0.0.1:3100'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6380'),
  SESSION_COOKIE_NAME: z.string().min(3).default('ess_pub_session'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(43200).default(480),
  MAX_ACTIVE_SESSIONS_PER_USER: z.coerce.number().int().min(1).max(100).default(10),
  SESSION_SECRET: z.string().min(32),
  CSRF_SECRET: z.string().min(32),
  ENCRYPTION_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_MASTER_KEY must be 64 hex characters (32 bytes)'),
  ENCRYPTION_PREVIOUS_MASTER_KEY: z
    .string()
    .regex(/^(?:|[0-9a-fA-F]{64})$/, 'ENCRYPTION_PREVIOUS_MASTER_KEY must be empty or 64 hex characters')
    .optional()
    .default(''),
  ENCRYPTION_KEY_VERSION: z.string().min(1).max(32).default('v1'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  REMOTE_CONFIG_KEY_ID: z.string().default('ess-rc-2026-v1'),
  REMOTE_CONFIG_PRIVATE_KEY_PEM: z.string().optional().default(''),
  REMOTE_CONFIG_PUBLIC_KEY_PEM: z.string().optional().default(''),
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional().default(''),
  PLAY_OAUTH_CLIENT_ID: z.string().optional().default(''),
  PLAY_OAUTH_CLIENT_SECRET: z.string().optional().default(''),
  GA4_OAUTH_CLIENT_ID: z.string().optional().default(''),
  GA4_OAUTH_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_OAUTH_REDIRECT_URI: z
    .string()
    .optional()
    .default('http://127.0.0.1:4100/api/v1/publisher/google-auth/callback'),
  ENABLE_BACKGROUND_SCHEDULER: z
    .preprocess(
      (val) => (val === 'false' || val === false ? false : val === 'true' || val === true ? true : val),
      z.boolean(),
    )
    .default(true),
  SCHEDULER_PROVIDER_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(10080).default(360),
  SCHEDULER_ALERTS_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),
  SCHEDULER_REPORTS_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
