import crypto from 'node:crypto';

const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

export function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomTokenHex(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function encryptSecret(
  plaintext: string,
  masterKeyHex: string,
  keyVersion: string,
  aadContext: string,
): string {
  const key = Buffer.from(masterKeyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('Master encryption key must decode to exactly 32 bytes');
  }
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: GCM_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    keyVersion,
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

function decryptWithKeyHex(
  keyVersion: string,
  iv: Buffer,
  tag: Buffer,
  ciphertext: Buffer,
  masterKeyHex: string,
  aadContext: string,
): { plaintext: string; keyVersion: string } {
  const key = Buffer.from(masterKeyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('Master encryption key must decode to exactly 32 bytes');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: GCM_TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return { plaintext: decrypted.toString('utf8'), keyVersion };
}

export function decryptSecret(
  envelope: string,
  masterKeyHex: string,
  aadContext: string,
  fallbackMasterKeyHex?: string,
): { plaintext: string; keyVersion: string } {
  const parts = envelope.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted secret envelope');
  }
  const [keyVersion, ivB64, tagB64, cipherB64] = parts as [string, string, string, string];
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(cipherB64, 'base64url');

  try {
    return decryptWithKeyHex(keyVersion, iv, tag, ciphertext, masterKeyHex, aadContext);
  } catch (primaryErr) {
    if (fallbackMasterKeyHex && /^[0-9a-fA-F]{64}$/.test(fallbackMasterKeyHex)) {
      return decryptWithKeyHex(keyVersion, iv, tag, ciphertext, fallbackMasterKeyHex, aadContext);
    }
    throw primaryErr;
  }
}

export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(record[k])}`);
  return `{${entries.join(',')}}`;
}

export function computeDimensionHash(dimensions: Record<string, string | number | null | undefined>): string {
  return sha256Hex(canonicalJsonStringify(dimensions));
}

export function signPayloadEd25519(canonicalPayload: string, privateKeyPem: string): string {
  const signature = crypto.sign(null, Buffer.from(canonicalPayload, 'utf8'), privateKeyPem);
  return signature.toString('base64');
}

export function verifyPayloadEd25519(
  canonicalPayload: string,
  signatureBase64: string,
  publicKeyPem: string,
): boolean {
  return crypto.verify(
    null,
    Buffer.from(canonicalPayload, 'utf8'),
    publicKeyPem,
    Buffer.from(signatureBase64, 'base64'),
  );
}
