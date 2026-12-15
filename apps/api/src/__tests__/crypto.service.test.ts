import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalJsonStringify,
  computeDimensionHash,
  decryptSecret,
  encryptSecret,
  signPayloadEd25519,
  verifyPayloadEd25519,
} from '../core/secrets/crypto.service.js';

describe('crypto.service', () => {
  const masterKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  it('encrypts and decrypts secrets with AAD binding', () => {
    const plaintext = JSON.stringify({ refresh_token: 'rt_test_12345' });
    const envelope = encryptSecret(plaintext, masterKeyHex, 'v1', 'ADMOB:sub_123');
    expect(envelope.startsWith('v1:')).toBe(true);
    expect(envelope).not.toContain('rt_test_12345');

    const decoded = decryptSecret(envelope, masterKeyHex, 'ADMOB:sub_123');
    expect(decoded.plaintext).toBe(plaintext);
    expect(decoded.keyVersion).toBe('v1');

    expect(() => decryptSecret(envelope, masterKeyHex, 'ADMOB:wrong_sub')).toThrow();
  });

  it('produces deterministic canonical JSON and dimension hashes', () => {
    const a = canonicalJsonStringify({ z: 1, a: { c: 3, b: 2 } });
    const b = canonicalJsonStringify({ a: { b: 2, c: 3 }, z: 1 });
    expect(a).toBe(b);
    expect(computeDimensionHash({ country: 'US', format: 'BANNER' })).toBe(
      computeDimensionHash({ format: 'BANNER', country: 'US' }),
    );
  });

  it('signs and verifies remote configuration payloads with Ed25519', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const canonical = canonicalJsonStringify({ gameKey: 'test-game', version: 2, adsEnabled: true });
    const signature = signPayloadEd25519(canonical, privateKey);

    expect(verifyPayloadEd25519(canonical, signature, publicKey)).toBe(true);
    expect(
      verifyPayloadEd25519(
        canonicalJsonStringify({ gameKey: 'test-game', version: 1, adsEnabled: true }),
        signature,
        publicKey,
      ),
    ).toBe(false);
  });
});
