/**
 * Plugin Signing — ed25519 signing and verification for plugin artifacts.
 *
 * Uses Node.js `crypto` module for ed25519 key generation, signing, and
 * verification. Signatures are stored alongside plugin versions.
 */

import { createHash, generateKeyPairSync, sign, verify } from 'crypto';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PluginSignature {
  publicKey: string;
  signature: string;
  algorithm: 'ed25519';
  artifactSha256: string;
}

export interface KeyPair {
  publicKey: string; // base64-encoded
  privateKey: string; // base64-encoded
}

// ---------------------------------------------------------------------------
// Key Generation
// ---------------------------------------------------------------------------

/**
 * Generate a new ed25519 key pair for plugin signing.
 */
export function generateSigningKeyPair(): KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' }
  });

  return {
    publicKey: publicKey.toString('base64'),
    privateKey: privateKey.toString('base64')
  };
}

// ---------------------------------------------------------------------------
// Signing
// ---------------------------------------------------------------------------

/**
 * Compute SHA-256 hash of artifact content.
 */
export function computeArtifactHash(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Sign plugin artifact content with an ed25519 private key.
 */
export function signPluginArtifact(
  artifactContent: Buffer,
  options: { privateKeyBase64: string; publicKeyBase64?: string }
): PluginSignature {
  const sha256 = computeArtifactHash(artifactContent);
  const privateKeyDer = Buffer.from(options.privateKeyBase64, 'base64');

  const privateKeyObj = {
    key: privateKeyDer,
    format: 'der' as const,
    type: 'pkcs8' as const
  };

  const signatureBuffer = sign(null, artifactContent, privateKeyObj);

  return {
    publicKey: options.publicKeyBase64 ?? '',
    signature: signatureBuffer.toString('base64'),
    algorithm: 'ed25519',
    artifactSha256: sha256
  };
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * Verify a plugin artifact signature against the public key.
 * Returns true if the signature is valid and the SHA-256 matches.
 */
export function verifyPluginArtifact(
  artifactContent: Buffer,
  signature: PluginSignature
): { valid: boolean; error?: string } {
  // Verify SHA-256 first
  const actualSha256 = computeArtifactHash(artifactContent);
  if (actualSha256 !== signature.artifactSha256) {
    return {
      valid: false,
      error: `SHA-256 mismatch: expected ${signature.artifactSha256}, got ${actualSha256}`
    };
  }

  try {
    const publicKeyDer = Buffer.from(signature.publicKey, 'base64');
    const signatureBuffer = Buffer.from(signature.signature, 'base64');

    const publicKeyObj = {
      key: publicKeyDer,
      format: 'der' as const,
      type: 'spki' as const
    };

    const isValid = verify(null, artifactContent, publicKeyObj, signatureBuffer);

    return { valid: isValid };
  } catch (err) {
    return {
      valid: false,
      error: `Verification failed: ${err instanceof Error ? err.message : 'unknown error'}`
    };
  }
}

/**
 * Verify that an artifact matches a known SHA-256 hash (quick check without
 * full signature verification).
 */
export function verifyArtifactHash(
  artifactContent: Buffer,
  expectedSha256: string
): boolean {
  return computeArtifactHash(artifactContent) === expectedSha256;
}
