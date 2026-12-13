import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Encrypted object storage for recordings. AES-256-GCM per object with a random IV;
 * file layout: [12-byte IV][16-byte auth tag][ciphertext].
 * The local-disk backend implements the same put/get/delete contract that an S3 /
 * GCS / Azure Blob backend would (with server-side encryption + this envelope layer).
 */
const root = path.join(config.dataDir, 'objects');
fs.mkdirSync(root, { recursive: true });

const safe = (key: string) => {
  if (!/^[a-z0-9/_-]+$/i.test(key)) throw new Error('Invalid object key');
  return path.join(root, key + '.enc');
};

export function putObject(key: string, data: Buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.storageKey, iv);
  const enc = Buffer.concat([cipher.update(data), cipher.final()]);
  const file = safe(key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([iv, cipher.getAuthTag(), enc]));
}

export function getObject(key: string): Buffer {
  const buf = fs.readFileSync(safe(key));
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.storageKey, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
}

export function deleteObject(key: string) {
  const f = safe(key);
  if (fs.existsSync(f)) fs.rmSync(f);
}

export const newObjectKey = (prefix: string) => `${prefix}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}`;
