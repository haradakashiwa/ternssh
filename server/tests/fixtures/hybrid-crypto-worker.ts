// Standalone Worker probe. No bindings, credentials, destinations, or persistent data.
import { Curve25519KeyExchange } from '../../src/ssh/kex-curve25519';
import { computeMlKem768X25519Secret, startMlKem768X25519 } from '../../src/ssh/kex-mlkem768x25519';
import { concat, encodeString } from '../../src/ssh/utils';

type KemPeer = {
  importKey(format: string, data: Uint8Array, algorithm: string, extractable: boolean, usages: string[]): Promise<CryptoKey>;
  encapsulateBits(algorithm: string, key: CryptoKey): Promise<{ ciphertext: ArrayBuffer; sharedKey: ArrayBuffer }>;
};

export default {
  async fetch(): Promise<Response> {
    try {
      const name = 'ML-KEM-768';
      const client = await startMlKem768X25519();
      const subtle = crypto.subtle as unknown as KemPeer;
      const clientKem = await subtle.importKey('raw-public', client.clientPublic.subarray(0, 1184), name, false, ['encapsulateBits']);
      const { ciphertext, sharedKey } = await subtle.encapsulateBits(name, clientKem);
      const peerX = await Curve25519KeyExchange.generateKeyPair(false);
      const serverPublic = concat(new Uint8Array(ciphertext), await Curve25519KeyExchange.exportRawPublicKey(peerX));
      const K = await computeMlKem768X25519Secret(client, serverPublic);
      const xSecret = await Curve25519KeyExchange.computeRawSharedSecret(peerX.privateKey, client.clientPublic.subarray(1184));
      const expected = encodeString(new Uint8Array(await crypto.subtle.digest('SHA-256', concat(new Uint8Array(sharedKey), xSecret))));
      const match = K.length === expected.length && K.every((byte, i) => byte === expected[i]);
      return Response.json({ clientBytes: client.clientPublic.length, serverBytes: serverPublic.length, sharedSecretMatches: match }, { status: match ? 200 : 500 });
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 500 });
    }
  },
};
