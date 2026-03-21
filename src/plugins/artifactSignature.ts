import { verify } from 'node:crypto';

export type SupportedSigningAlgorithm = 'ed25519';

function normalizeSigningAlgorithm(
  raw: string | null | undefined
): SupportedSigningAlgorithm | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return null;
  if (value === 'ed25519') return 'ed25519';
  return null;
}

function normalizeBase64(input: string): string {
  return input.trim().replace(/-/g, '+').replace(/_/g, '/');
}

function padBase64(input: string): string {
  const mod = input.length % 4;
  if (mod === 0) return input;
  return input + '='.repeat(4 - mod);
}

function decodeBase64Bytes(name: string, raw: string): Buffer {
  const normalized = normalizeBase64(raw);
  if (!normalized) throw new Error(`${name} is required`);
  const padded = padBase64(normalized);

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded)) {
    throw new Error(`${name} must be base64`);
  }

  const buf = Buffer.from(padded, 'base64');
  if (buf.byteLength === 0) throw new Error(`${name} decoded to empty`);

  const reencoded = buf.toString('base64').replace(/=+$/g, '');
  const expected = padded.replace(/=+$/g, '');
  if (reencoded !== expected) {
    throw new Error(`${name} must be canonical base64`);
  }

  return buf;
}

export function verifyArtifactSignature(options: {
  artifactBytes: Buffer;
  algorithm: string | null | undefined;
  signatureBase64: string;
  publicKeyBase64: string;
}): { valid: boolean; error?: string } {
  const algorithm = normalizeSigningAlgorithm(options.algorithm);
  if (!algorithm) {
    return {
      valid: false,
      error: `Unsupported signing algorithm: ${String(options.algorithm ?? '') || 'missing'}`
    };
  }

  if (algorithm === 'ed25519') {
    let publicKeyDer: Buffer;
    let signatureBytes: Buffer;
    try {
      publicKeyDer = decodeBase64Bytes('artifact_signing_public_key', options.publicKeyBase64);
      signatureBytes = decodeBase64Bytes('artifact_signature', options.signatureBase64);
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Invalid signature encoding'
      };
    }

    try {
      const ok = verify(
        null,
        options.artifactBytes,
        { key: publicKeyDer, format: 'der', type: 'spki' },
        signatureBytes
      );
      return ok ? { valid: true } : { valid: false, error: 'Signature verification failed' };
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Signature verification failed'
      };
    }
  }

  return { valid: false, error: 'Unsupported signing algorithm' };
}
