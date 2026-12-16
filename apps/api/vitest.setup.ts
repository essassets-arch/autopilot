import path from 'node:path';
import { existsSync } from 'node:fs';
import dotenv from 'dotenv';

const rootEnv = path.resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}

const pgPass = process.env.POSTGRES_PASSWORD || 'ess_pub_local_dev_only';
const rdPass = process.env.REDIS_PASSWORD || '';
const redisAuth = rdPass ? `:${encodeURIComponent(rdPass)}@` : '';

// Isolate integration tests from the live local development database & Redis keyspace.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  `postgresql://ess_pub:${encodeURIComponent(pgPass)}@127.0.0.1:5440/ess_publisher_test?schema=public`;
process.env.REDIS_URL =
  process.env.TEST_REDIS_URL || `redis://${redisAuth}127.0.0.1:6380/1`;
