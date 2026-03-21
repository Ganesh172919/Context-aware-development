import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  installMarketplacePlugin,
  readPluginInstallState
} from '../src/plugins/marketplaceInstaller.js';

function createEd25519KeyPairBase64(): { publicKeyBase64: string; privateKeyBase64: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' }
  });
  return {
    publicKeyBase64: publicKey.toString('base64'),
    privateKeyBase64: privateKey.toString('base64')
  };
}

function signEd25519Base64(artifactBytes: Buffer, privateKeyBase64: string): string {
  const privateKeyDer = Buffer.from(privateKeyBase64, 'base64');
  const signature = sign(null, artifactBytes, { key: privateKeyDer, format: 'der', type: 'pkcs8' });
  return signature.toString('base64');
}

describe('marketplace installer signature verification', () => {
  it('installs when signature verifies and stores signing metadata', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-plugin-install-sign-'));
    const artifactBytes = Buffer.from('export function run() { return { ok: true }; }\n', 'utf8');

    const { publicKeyBase64, privateKeyBase64 } = createEd25519KeyPairBase64();
    const signatureBase64 = signEd25519Base64(artifactBytes, privateKeyBase64);

    const pluginId = '33333333-3333-4333-8333-333333333333';

    const installed = await installMarketplacePlugin({
      projectRoot: tmpRoot,
      pluginId,
      version: '1.2.3',
      entrypoint: 'plugin.mjs',
      artifactBytes,
      expectedSha256: null,
      requireSignature: true,
      trustedSigningPublicKey: publicKeyBase64,
      artifactSignature: {
        algorithm: 'ed25519',
        publicKey: publicKeyBase64,
        signature: signatureBase64
      }
    });

    const onDisk = await fs.readFile(installed.entryAbsPath, 'utf8');
    expect(onDisk).toContain('export function run');

    const state = await readPluginInstallState({ projectRoot: tmpRoot });
    expect(state.plugins).toHaveLength(1);
    expect(state.plugins[0]).toMatchObject({
      plugin_id: pluginId,
      version: '1.2.3',
      entrypoint: 'plugin.mjs',
      artifact_signature: signatureBase64,
      artifact_signing_public_key: publicKeyBase64,
      artifact_signing_algorithm: 'ed25519'
    });
  });

  it('rejects invalid signatures when required', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-plugin-install-badsig-'));
    const artifactBytes = Buffer.from('console.log("ok")\n', 'utf8');

    const { publicKeyBase64, privateKeyBase64 } = createEd25519KeyPairBase64();
    const signatureBase64 = signEd25519Base64(Buffer.from('different', 'utf8'), privateKeyBase64);

    await expect(
      installMarketplacePlugin({
        projectRoot: tmpRoot,
        pluginId: '44444444-4444-4444-8444-444444444444',
        version: '0.0.1',
        entrypoint: 'plugin.mjs',
        artifactBytes,
        expectedSha256: null,
        requireSignature: true,
        trustedSigningPublicKey: publicKeyBase64,
        artifactSignature: {
          algorithm: 'ed25519',
          publicKey: publicKeyBase64,
          signature: signatureBase64
        }
      })
    ).rejects.toThrow(/signature/i);
  });

  it('rejects missing signatures when required', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-plugin-install-nosig-'));
    const artifactBytes = Buffer.from('console.log("ok")\n', 'utf8');

    await expect(
      installMarketplacePlugin({
        projectRoot: tmpRoot,
        pluginId: '55555555-5555-4555-8555-555555555555',
        version: '0.0.2',
        entrypoint: 'plugin.mjs',
        artifactBytes,
        expectedSha256: null,
        requireSignature: true
      })
    ).rejects.toThrow(/signature/i);
  });
});
