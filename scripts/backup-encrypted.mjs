import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

function parseEnvFile(filePath) {
  const map = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i > 0) map[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return map;
}

const env = parseEnvFile('D:/autopilot/.env');
const masterKeyHex = env.ENCRYPTION_MASTER_KEY;
if (!masterKeyHex || !/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
  throw new Error('Valid 64-hex ENCRYPTION_MASTER_KEY is required in .env');
}
const key = Buffer.from(masterKeyHex, 'hex');
const AAD = Buffer.from('ess_publisher_db_backup_v1', 'utf8');

const decryptArgIdx = process.argv.indexOf('--verify-file');
if (decryptArgIdx >= 0) {
  const encPath = process.argv[decryptArgIdx + 1];
  if (!encPath || !fs.existsSync(encPath)) throw new Error('Specify a valid encrypted .sql.enc file');
  const buf = fs.readFileSync(encPath);
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const cipherText = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  const plainSql = zlib.gunzipSync(compressed).toString('utf8');
  console.log(JSON.stringify({ verified: true, file: encPath, sqlBytes: plainSql.length }));
  process.exit(0);
}

const backupsDir = path.resolve('D:/autopilot/backups');
fs.mkdirSync(backupsDir, { recursive: true });
const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const outFile = path.join(backupsDir, `ess_publisher_${ts}.sql.enc`);

const sqlDump = execFileSync(
  'docker',
  ['exec', 'ess-autopilot-postgres', 'pg_dump', '-U', 'ess_pub', '-d', 'ess_publisher', '-F', 'p'],
  { maxBuffer: 64 * 1024 * 1024 },
);

const gz = zlib.gzipSync(sqlDump, { level: 9 });
const iv = crypto.randomBytes(12);
const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
cipher.setAAD(AAD);
const encrypted = Buffer.concat([cipher.update(gz), cipher.final()]);
const tag = cipher.getAuthTag();

fs.writeFileSync(outFile, Buffer.concat([iv, tag, encrypted]));
console.log(JSON.stringify({ encryptedBackup: outFile, bytes: fs.statSync(outFile).size }));
