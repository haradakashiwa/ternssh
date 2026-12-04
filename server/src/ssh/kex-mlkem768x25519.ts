import { Curve25519KeyExchange } from './kex-curve25519';
import { SSH_MSG_KEX_ECDH_INIT, SSH_MSG_KEX_ECDH_REPLY } from './types';
import { concat, encodeString, readUint32 } from './utils';

const ML_KEM = 'ML-KEM-768';
const ML_KEM_PUBLIC_KEY_LENGTH = 1184;
const ML_KEM_CIPHERTEXT_LENGTH = 1088;
const X25519_LENGTH = 32;

type MlKemSubtle = {
  generateKey(algorithm: string, extractable: boolean, usages: string[]): Promise<CryptoKeyPair>;
  exportKey(format: 'raw-public', key: CryptoKey): Promise<ArrayBuffer>;
  decapsulateBits(algorithm: string, key: CryptoKey, ciphertext: Uint8Array): Promise<ArrayBuffer>;
};

export type MlKem768X25519State = {
  mlKemPrivateKey: CryptoKey;
  x25519PrivateKey: CryptoKey;
  clientPublic: Uint8Array;
};

function mlKemSubtle(): MlKemSubtle {
  const subtle = crypto.subtle as unknown as MlKemSubtle;
  if (typeof subtle.decapsulateBits !== 'function') {
    throw new Error('ML-KEM-768 is unavailable: enable webcrypto_modern_algorithms in Cloudflare Workers');
  }
  return subtle;
}

export async function startMlKem768X25519(): Promise<MlKem768X25519State> {
  const subtle = mlKemSubtle();
  const [mlKem, x25519] = await Promise.all([
    subtle.generateKey(ML_KEM, false, ['decapsulateBits']),
    Curve25519KeyExchange.generateKeyPair(false),
  ]);
  const [kemPublic, xPublic] = await Promise.all([
    subtle.exportKey('raw-public', mlKem.publicKey).then((raw) => new Uint8Array(raw)),
    Curve25519KeyExchange.exportRawPublicKey(x25519),
  ]);
  if (kemPublic.length !== ML_KEM_PUBLIC_KEY_LENGTH || xPublic.length !== X25519_LENGTH) {
    throw new Error('Invalid ML-KEM-768/X25519 client public key length');
  }
  return {
    mlKemPrivateKey: mlKem.privateKey,
    x25519PrivateKey: x25519.privateKey,
    clientPublic: concat(kemPublic, xPublic),
  };
}

export function buildMlKem768X25519Init(state: MlKem768X25519State): Uint8Array {
  return concat(new Uint8Array([SSH_MSG_KEX_ECDH_INIT]), encodeString(state.clientPublic));
}

export function parseMlKem768X25519Reply(payload: Uint8Array) {
  if (payload[0] !== SSH_MSG_KEX_ECDH_REPLY) throw new Error('Invalid hybrid KEX reply type');
  let offset = 1;
  const readString = () => {
    if (payload.length - offset < 4) throw new Error('Truncated hybrid KEX reply');
    const size = readUint32(payload, offset);
    offset += 4;
    if (size > payload.length - offset) throw new Error('Truncated hybrid KEX reply');
    const value = payload.subarray(offset, offset + size);
    offset += size;
    return value;
  };
  const hostKey = readString();
  const serverRawPublicKey = readString();
  const signature = readString();
  if (serverRawPublicKey.length !== ML_KEM_CIPHERTEXT_LENGTH + X25519_LENGTH) {
    throw new Error('Invalid ML-KEM-768/X25519 server reply length');
  }
  if (hostKey.length === 0 || signature.length === 0 || offset !== payload.length) {
    throw new Error('Invalid hybrid KEX reply framing');
  }
  return { hostKey, serverRawPublicKey, signature };
}

export async function computeMlKem768X25519Secret(
  state: MlKem768X25519State,
  serverPublic: Uint8Array,
): Promise<Uint8Array> {
  if (serverPublic.length !== ML_KEM_CIPHERTEXT_LENGTH + X25519_LENGTH) {
    throw new Error('Invalid ML-KEM-768/X25519 server reply length');
  }
  const kemSecret = new Uint8Array(await mlKemSubtle().decapsulateBits(
    ML_KEM, state.mlKemPrivateKey, serverPublic.subarray(0, ML_KEM_CIPHERTEXT_LENGTH),
  ));
  let xSecret: Uint8Array | undefined;
  let material: Uint8Array | undefined;
  let hash: Uint8Array | undefined;
  try {
    if (kemSecret.length !== 32) throw new Error('Invalid ML-KEM-768 shared secret length');
    xSecret = await Curve25519KeyExchange.computeRawSharedSecret(
      state.x25519PrivateKey, serverPublic.subarray(ML_KEM_CIPHERTEXT_LENGTH),
    );
    // RFC 10042 §§2.4–2.5: K is the SSH string of the hash, not an mpint.
    material = concat(kemSecret, xSecret);
    hash = new Uint8Array(await crypto.subtle.digest('SHA-256', material));
    return encodeString(hash);
  } finally {
    kemSecret.fill(0);
    xSecret?.fill(0);
    material?.fill(0);
    hash?.fill(0);
  }
}
