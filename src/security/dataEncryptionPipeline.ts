import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('data-encryption');

type EncryptionVersion = 'v1';

function loadKey(): Buffer {
  const raw = process.env['CAD_DATA_ENCRYPTION_KEY'];
  if (!raw) {
    const key = randomBytes(32);
    log.warn('No CAD_DATA_ENCRYPTION_KEY set; using ephemeral key (dev only)');
    return key;
  }

  // Accept hex or base64.
  const trimmed = raw.trim();
  const hexLike = /^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length >= 64;
  const key = hexLike ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  if (key.length !== 32) {
    throw new Error('CAD_DATA_ENCRYPTION_KEY must decode to 32 bytes for AES-256-GCM');
  }
  return key;
}

export class DataEncryptionPipeline {
  private readonly key: Buffer;

  constructor(key?: Buffer) {
    this.key = key ?? loadKey();
  }

  encryptString(plaintext: string, aad?: string): string {
    const version: EncryptionVersion = 'v1';
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const enc = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, tag, enc]).toString('base64url');
    return `${version}:${payload}`;
  }

  decryptString(ciphertext: string, aad?: string): string {
    const [version, payload] = ciphertext.split(':', 2) as [string, string | undefined];
    if (version !== 'v1' || !payload) throw new Error('Unsupported ciphertext format');
    const data = Buffer.from(payload, 'base64url');
    const iv = data.subarray(0, 12);
    const tag = data.subarray(12, 28);
    const enc = data.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    const out = Buffer.concat([decipher.update(enc), decipher.final()]);
    return out.toString('utf8');
  }

  encryptJson(value: unknown, aad?: string): string {
    return this.encryptString(JSON.stringify(value), aad);
  }

  decryptJson(ciphertext: string, aad?: string): unknown {
    const json = this.decryptString(ciphertext, aad);
    return JSON.parse(json) as unknown;
  }
}

let _pipeline: DataEncryptionPipeline | null = null;

export function getDataEncryptionPipeline(): DataEncryptionPipeline {
  if (!_pipeline) _pipeline = new DataEncryptionPipeline();
  return _pipeline;
}

export function resetDataEncryptionPipeline(): void {
  _pipeline = null;
}

