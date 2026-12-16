import type { FastifyServerOptions } from 'fastify';
import type { AppEnv } from './env.js';

export function buildLoggerOptions(env: AppEnv): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') {
    return false;
  }
  return {
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'req.headers["x-ess-sdk-key"]',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.secretKey',
        '*.statsApiKey',
        '*.encryptedTokens',
        '*.encryptedCredentials',
        '*.mfaSecretEncrypted',
        '*.totpCode',
        '*.sdkClientKey',
        '*.sdkClientKeyHash',
        '*.refreshToken',
        '*.accessToken',
        '*.clientSecret',
        '*.privateKeyPem',
      ],
      censor: '[REDACTED]',
    },
  };
}
