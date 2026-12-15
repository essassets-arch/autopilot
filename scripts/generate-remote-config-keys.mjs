import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates an Ed25519 keypair for signing ESS Remote Configuration bundles.
 * Never prints or writes secrets into Git-tracked files; writes PEMs (escaped) to local .env if requested.
 */
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const escapedPriv = privateKey.replace(/\r?\n/g, '\\n');
const escapedPub = publicKey.replace(/\r?\n/g, '\\n');

if (process.argv.includes('--write-env')) {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    throw new Error(`Missing ${envPath}. Copy .env.example to .env first.`);
  }
  let content = fs.readFileSync(envPath, 'utf8');
  const setOrAppend = (key, val) => {
    const regex = new RegExp(`^${key}=.*$`, 'm');
    const line = `${key}="${val}"`;
    content = regex.test(content) ? content.replace(regex, line) : `${content.trimEnd()}\n${line}\n`;
  };
  setOrAppend('REMOTE_CONFIG_PRIVATE_KEY_PEM', escapedPriv);
  setOrAppend('REMOTE_CONFIG_PUBLIC_KEY_PEM', escapedPub);
  fs.writeFileSync(envPath, content, 'utf8');
  console.log('Updated local .env with freshly generated Ed25519 REMOTE_CONFIG_* keys (keypair kept local, not printed).');
} else {
  console.log('Generated Ed25519 public verification key:');
  console.log(publicKey);
  console.log('Pass --write-env to populate your local gitignored .env file.');
}
