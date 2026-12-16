import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('D:/autopilot/apps/api/package.json');
const { Client } = require('pg');

function parseEnvFile(path) {
  const map = {};
  if (!fs.existsSync(path)) return map;
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i > 0) {
      map[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return map;
}

const env = parseEnvFile('D:/autopilot/.env');
const ex = parseEnvFile('D:/autopilot/.env.example');

const failures = [];
const warnings = [];
const passes = [];

if (!Object.keys(env).length) {
  failures.push('Missing D:/autopilot/.env');
} else {
  for (const k of [
    'BOOTSTRAP_ADMIN_PASSWORD',
    'POSTGRES_PASSWORD',
    'REDIS_PASSWORD',
    'DATABASE_URL',
    'REDIS_URL',
    'SESSION_SECRET',
    'CSRF_SECRET',
    'ENCRYPTION_MASTER_KEY',
  ]) {
    if (!env[k]) {
      failures.push(`Missing required secret/env key: ${k}`);
    } else if (ex[k] && env[k] === ex[k]) {
      failures.push(`${k} still matches .env.example template default`);
    } else {
      passes.push(`${k} is set and distinct from .env.example default`);
    }
  }

  if (env.ENCRYPTION_MASTER_KEY && !/^[0-9a-fA-F]{64}$/.test(env.ENCRYPTION_MASTER_KEY)) {
    failures.push('ENCRYPTION_MASTER_KEY is not 64 hex chars (32 bytes)');
  }
  if (!env.REMOTE_CONFIG_PRIVATE_KEY_PEM || !env.REMOTE_CONFIG_PUBLIC_KEY_PEM) {
    failures.push('Ed25519 REMOTE_CONFIG_* signing keys are missing');
  } else {
    passes.push('Ed25519 remote config keypair configured');
  }

  if (env.NODE_ENV === 'production') {
    if (!env.WEB_ORIGIN?.startsWith('https://')) {
      failures.push('WEB_ORIGIN must use https:// when NODE_ENV=production');
    }
    if (!env.GOOGLE_OAUTH_REDIRECT_URI?.startsWith('https://')) {
      failures.push('GOOGLE_OAUTH_REDIRECT_URI must use https:// when NODE_ENV=production');
    }
    if (Number(env.TRUST_PROXY_HOPS ?? '0') < 1) {
      warnings.push('TRUST_PROXY_HOPS is 0 in production; set to exact proxy hop count behind Caddy/Nginx/Cloudflare');
    }
  } else {
    passes.push(`Local mode (${env.NODE_ENV || 'development'}): loopback HTTP explicitly permitted`);
  }
}

if (env.DATABASE_URL) {
  const client = new Client({ connectionString: env.DATABASE_URL });
  try {
    await client.connect();
    const res = await client.query(
      'SELECT email, "mfaEnabled" FROM "User" WHERE status = \'ACTIVE\'',
    );
    const noMfa = res.rows.filter((r) => !r.mfaEnabled).map((r) => r.email);
    if (noMfa.length > 0) {
      warnings.push(`Active admin account(s) without TOTP MFA enrolled: ${noMfa.join(', ')}`);
    } else {
      passes.push('All active admin accounts have TOTP MFA enabled');
    }
  } catch (err) {
    warnings.push(`Skipped live Postgres MFA check (${err instanceof Error ? err.message : 'unavailable'})`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

console.log(JSON.stringify({ passes, warnings, failures }, null, 2));
if (failures.length > 0) {
  process.exit(1);
}
