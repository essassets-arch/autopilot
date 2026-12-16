import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire('D:/autopilot/apps/api/package.json');
const { Client } = require('pg');

const ENV_PATH = 'D:/autopilot/.env';
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

function parseEnv(filePath) {
  const rawLines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  const map = {};
  for (const line of rawLines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const idx = t.indexOf('=');
    if (idx > 0) {
      map[t.slice(0, idx).trim()] = t.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return { rawLines, map };
}

function decryptEnvelope(envelope, keyHex, aad) {
  const parts = envelope.split(':');
  if (parts.length !== 4) throw new Error('Malformed encrypted envelope');
  const [, ivB64, tagB64, cipherB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    Buffer.from(keyHex, 'hex'),
    Buffer.from(ivB64, 'base64url'),
    { authTagLength: GCM_TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(cipherB64, 'base64url')), decipher.final()]).toString('utf8');
}

function encryptEnvelope(plaintext, keyHex, keyVersion, aad) {
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv, {
    authTagLength: GCM_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [keyVersion, iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join(':');
}

const apply = process.argv.includes('--apply');
const { rawLines, map } = parseEnv(ENV_PATH);
const oldKey = map.ENCRYPTION_MASTER_KEY;
if (!oldKey || !/^[0-9a-fA-F]{64}$/.test(oldKey)) {
  throw new Error('Valid 64-hex ENCRYPTION_MASTER_KEY missing in .env');
}

const currentVerNum = Number(String(map.ENCRYPTION_KEY_VERSION || 'v1').replace(/^v/i, '')) || 1;
const nextVersion = `v${currentVerNum + 1}`;
const nextKey = crypto.randomBytes(32).toString('hex');

const client = new Client({ connectionString: map.DATABASE_URL });
await client.connect();
try {
  const googleRows = (await client.query('SELECT id, provider, "googleSubjectId", "encryptedTokens" FROM "GoogleConnection"')).rows;
  const unityRows = (await client.query('SELECT id, "organizationId", "encryptedCredentials" FROM "UnityAdsConnection"')).rows;
  const mfaRows = (await client.query('SELECT id, "mfaSecretEncrypted" FROM "User" WHERE "mfaSecretEncrypted" IS NOT NULL')).rows;

  const reencryptedGoogle = googleRows
    .filter((r) => r.encryptedTokens !== 'REVOKED')
    .map((r) => ({
      id: r.id,
      cipher: encryptEnvelope(
        decryptEnvelope(r.encryptedTokens, oldKey, `${r.provider}:${r.googleSubjectId}`),
        nextKey,
        nextVersion,
        `${r.provider}:${r.googleSubjectId}`,
      ),
    }));

  const reencryptedUnity = unityRows
    .filter((r) => r.encryptedCredentials !== 'REVOKED')
    .map((r) => ({
      id: r.id,
      cipher: encryptEnvelope(
        decryptEnvelope(r.encryptedCredentials, oldKey, `unity_ads:${r.organizationId}`),
        nextKey,
        nextVersion,
        `unity_ads:${r.organizationId}`,
      ),
    }));

  const reencryptedMfa = mfaRows.map((r) => ({
    id: r.id,
    cipher: encryptEnvelope(
      decryptEnvelope(r.mfaSecretEncrypted, oldKey, `user-mfa:${r.id}`),
      nextKey,
      nextVersion,
      `user-mfa:${r.id}`,
    ),
  }));

  if (!apply) {
    console.log(
      JSON.stringify({
        dryRun: true,
        nextVersion,
        googleRowsVerified: reencryptedGoogle.length,
        unityRowsVerified: reencryptedUnity.length,
        mfaRowsVerified: reencryptedMfa.length,
        hint: 'Pass --apply to commit atomic key rotation.',
      }),
    );
  } else {
    await client.query('BEGIN');
    for (const row of reencryptedGoogle) {
      await client.query(
        'UPDATE "GoogleConnection" SET "encryptedTokens" = $1, "encryptionKeyVersion" = $2 WHERE id = $3',
        [row.cipher, nextVersion, row.id],
      );
    }
    for (const row of reencryptedUnity) {
      await client.query(
        'UPDATE "UnityAdsConnection" SET "encryptedCredentials" = $1, "encryptionKeyVersion" = $2 WHERE id = $3',
        [row.cipher, nextVersion, row.id],
      );
    }
    for (const row of reencryptedMfa) {
      await client.query(
        'UPDATE "User" SET "mfaSecretEncrypted" = $1, "mfaKeyVersion" = $2 WHERE id = $3',
        [row.cipher, nextVersion, row.id],
      );
    }
    await client.query('COMMIT');

    const updates = {
      ENCRYPTION_PREVIOUS_MASTER_KEY: oldKey,
      ENCRYPTION_MASTER_KEY: nextKey,
      ENCRYPTION_KEY_VERSION: nextVersion,
    };
    const seen = new Set();
    const outLines = rawLines.map((line) => {
      const idx = line.indexOf('=');
      if (idx <= 0 || line.trim().startsWith('#')) return line;
      const k = line.slice(0, idx).trim();
      if (Object.prototype.hasOwnProperty.call(updates, k)) {
        seen.add(k);
        return `${k}=${updates[k]}`;
      }
      return line;
    });
    for (const [k, v] of Object.entries(updates)) {
      if (!seen.has(k)) outLines.push(`${k}=${v}`);
    }
    fs.writeFileSync(ENV_PATH, outLines.join('\n').replace(/\n+$/, '\n'), 'utf8');

    console.log(
      JSON.stringify({
        rotated: true,
        newKeyVersion: nextVersion,
        googleRowsUpdated: reencryptedGoogle.length,
        unityRowsUpdated: reencryptedUnity.length,
        mfaRowsUpdated: reencryptedMfa.length,
      }),
    );
  }
} finally {
  await client.end();
}
