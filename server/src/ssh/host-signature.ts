import { concat, readUint32 } from './utils';

export const HYBRID_HOST_KEY_ALGORITHM = 'ssh-mldsa44-ed25519';
const encoder = new TextEncoder();
const prefix = encoder.encode('CompositeAlgorithmSignatures2025');
const label = encoder.encode('COMPSIG-MLDSA44-Ed25519-SHA512');

export function signatureFields(blob: Uint8Array): { algorithm: string; body: Uint8Array } {
  const nameLength = readUint32(blob, 0);
  if (!nameLength || nameLength > 64 || blob.length < 8 + nameLength) throw new Error('Invalid SSH signature or key framing');
  const algorithm = new TextDecoder().decode(blob.subarray(4, 4 + nameLength));
  const body = blob.subarray(8 + nameLength);
  if (!body.length || body.length !== readUint32(blob, 4 + nameLength)) throw new Error('Invalid SSH signature or key length');
  return { algorithm, body };
}

export async function verifyHybridHostSignature(key: Uint8Array, signature: Uint8Array, exchangeHash: Uint8Array): Promise<boolean> {
  if (key.length !== 1312 + 32 || signature.length !== 2420 + 64) return false;
  // OpenSSH 10.6 composite signing uses an empty SSH context and a labeled ML-DSA context.
  const message = concat(prefix, label, Uint8Array.of(0), new Uint8Array(await crypto.subtle.digest('SHA-512', exchangeHash)));
  const [pq, classical] = await Promise.all([
    crypto.subtle.importKey('raw-public' as 'raw', key.slice(0, 1312), 'ML-DSA-44', false, ['verify']),
    crypto.subtle.importKey('raw', key.slice(1312), 'Ed25519', false, ['verify']),
  ]);
  const mldsa = { name: 'ML-DSA-44', context: label };
  const [pqValid, classicalValid] = await Promise.all([
    crypto.subtle.verify(mldsa, pq, signature.slice(0, 2420), message),
    crypto.subtle.verify('Ed25519', classical, signature.slice(2420), message),
  ]);
  return pqValid && classicalValid;
}
