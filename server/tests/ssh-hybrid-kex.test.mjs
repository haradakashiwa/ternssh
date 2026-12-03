import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { KEXInitBuilder, negotiate, parseKEXInit } from '../src/ssh/kex.ts';
import { Curve25519KeyExchange } from '../src/ssh/kex-curve25519.ts';
import {
  buildMlKem768X25519Init, computeMlKem768X25519Secret,
  parseMlKem768X25519Reply, startMlKem768X25519,
} from '../src/ssh/kex-mlkem768x25519.ts';
import { concat, encodeString, readUint32 } from '../src/ssh/utils.ts';

const hybrid = 'mlkem768x25519-sha256';
const curve = 'curve25519-sha256';
const nist = 'ecdh-sha2-nistp256';

test('KEXINIT advertises hybrid first, retains both classical methods, and rejects no match', () => {
  const { kexAlgorithms } = parseKEXInit(KEXInitBuilder.build());
  assert.deepEqual(kexAlgorithms, [hybrid, curve, nist]);
  assert.equal(negotiate(kexAlgorithms, [nist, curve, hybrid]), hybrid);
  assert.equal(negotiate(kexAlgorithms, [hybrid]), hybrid);
  assert.equal(negotiate(kexAlgorithms, [curve]), curve);
  assert.equal(negotiate(kexAlgorithms, [nist]), nist);
  assert.throws(() => negotiate(kexAlgorithms, ['sntrup761x25519-sha512'], 'KEX algorithm'), /No common KEX algorithm/);
});

test('hybrid reply parser enforces exact fields and rejects truncated or malformed frames', () => {
  const reply = (length) => concat(Uint8Array.of(31), encodeString('host'),
    encodeString(new Uint8Array(length)), encodeString('signature'));
  const good = reply(1120);
  assert.equal(parseMlKem768X25519Reply(good).serverRawPublicKey.length, 1120);
  for (const invalid of [reply(1119), reply(1121), good.slice(0, -1),
    good.slice(0, 3), concat(good, Uint8Array.of(0)), Uint8Array.of(21)]) {
    assert.throws(() => parseMlKem768X25519Reply(invalid), /hybrid KEX|ML-KEM-768/);
  }
});

test('hybrid K matches separate encapsulation and raw X25519, with SSH string framing', {
  skip: typeof crypto.subtle.encapsulateBits !== 'function' ? 'Requires Node.js 24.7+ with ML-KEM Web Crypto' : false,
}, async () => {
  const state = await startMlKem768X25519();
  const client = buildMlKem768X25519Init(state);
  assert.equal(client[0], 30);
  assert.equal(readUint32(client, 1), 1216);
  assert.equal(client.length, 1221);
  assert.equal(state.mlKemPrivateKey.extractable, false);
  assert.equal(state.x25519PrivateKey.extractable, false);
  const kem = await crypto.subtle.importKey('raw-public', client.subarray(5, 1189), 'ML-KEM-768', false, ['encapsulateBits']);
  const { ciphertext, sharedKey } = await crypto.subtle.encapsulateBits('ML-KEM-768', kem);
  const xServer = await Curve25519KeyExchange.generateKeyPair(false);
  const xServerPublic = await Curve25519KeyExchange.exportRawPublicKey(xServer);
  const xClientPublic = await crypto.subtle.importKey('raw', client.subarray(1189), 'X25519', false, []);
  const xShared = await crypto.subtle.deriveBits({ name: 'X25519', public: xClientPublic }, xServer.privateKey, 256);
  const digest = createHash('sha256').update(new Uint8Array(sharedKey)).update(new Uint8Array(xShared)).digest();
  const server = concat(new Uint8Array(ciphertext), xServerPublic);
  const K = await computeMlKem768X25519Secret(state, server);
  assert.deepEqual(Buffer.from(K), Buffer.concat([Buffer.from([0, 0, 0, 32]), digest]));
  await assert.rejects(computeMlKem768X25519Secret(state, server.subarray(1)), /server reply length/);
  await assert.rejects(computeMlKem768X25519Secret(state, concat(new Uint8Array(ciphertext), new Uint8Array(32))));
});
