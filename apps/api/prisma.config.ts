import path from 'node:path';
import { existsSync } from 'node:fs';
import dotenv from 'dotenv';
import { defineConfig, env } from 'prisma/config';

const localEnv = path.resolve(process.cwd(), '.env');
const rootEnv = path.resolve(process.cwd(), '../../.env');
if (existsSync(localEnv)) {
  dotenv.config({ path: localEnv });
} else if (existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
