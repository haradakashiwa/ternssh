import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { SSHSession } from '../src/ssh/session.ts';
import { KEXInitBuilder } from '../src/ssh/kex.ts';
import { SSHPacketBuilder, SSHPacketParser } from '../src/ssh/packet.ts';
import { concat, encodeString, readUint32 } from '../src/ssh/utils.ts';

const hybrid = 'mlkem768x25519-sha256';
const curve = 'curve25519-sha256';
const nist = 'ecdh-sha2-nistp256';
const sshd = process.env.TERNSSH_TEST_SSHD;
const loopback = '127.0.0.1';

async function startSession(port, privateKey, expectedFingerprint) {
  const tcp = createConnection({ host: loopback, port });
  await once(tcp, 'connect');
  const streams = Duplex.toWeb(tcp);
  const events = [];
  const session = new SSHSession({ send: (message) => events.push(JSON.parse(message)), close() {} },
    { ...streams, close: () => tcp.destroy() },
    { host: loopback, port, username: userInfo().username, authMethod: 'publickey', privateKey, password: '', expectedFingerprint },
    true, true, undefined, true);
  await session.startHandshake();
  return { session, events };
}

async function waitFor(check, details) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await delay(25);
  }
  assert.fail(`Timed out: ${JSON.stringify(details())}`);
}

async function reservePort() {
  const listener = createServer();
  listener.listen(0, loopback);
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function configPath(path) {
  return `"${path.replaceAll('\\', '/')}"`;
}

test('TernSSH negotiates with OpenSSH 9.9+ over TCP with strict host verification and real authentication', {
  skip: !sshd ? 'Set TERNSSH_TEST_SSHD to the absolute path to OpenSSH 9.9+ sshd' : false,
  timeout: 45000,
}, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ternssh-kex-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const keygen = process.env.TERNSSH_TEST_SSH_KEYGEN || join(dirname(sshd), process.platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen');
  const host = join(dir, 'host');
  const client = join(dir, 'client');
  for (const path of [host, client]) execFileSync(keygen, ['-q', '-t', 'ed25519', '-N', '', '-f', path]);
  const privateKey = await readFile(client, 'utf8');
  const fingerprint = execFileSync(keygen, ['-lf', `${host}.pub`], { encoding: 'utf8' }).split(/\s+/)[1];
  const cases = [
    [`${nist},${curve},${hybrid}`, hybrid], [hybrid, hybrid], [curve, curve], [nist, nist],
    ['sntrup761x25519-sha512@openssh.com', null],
  ];
  for (const [offered, expected] of cases) {
    await t.test(offered, async () => {
      const port = await reservePort();
      const cfg = join(dir, 'sshd_config');
      await writeFile(cfg, [
        `ListenAddress ${loopback}`, `Port ${port}`, `HostKey ${configPath(host)}`,
        `AuthorizedKeysFile ${configPath(`${client}.pub`)}`, `PidFile ${configPath(join(dir, 'pid'))}`,
        'StrictModes no', 'PubkeyAuthentication yes', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
        'HostKeyAlgorithms ssh-ed25519', `KexAlgorithms ${offered}`, 'PermitRootLogin prohibit-password', 'LogLevel VERBOSE', '',
      ].join('\n'));
      const child = spawn(sshd, ['-D', '-e', '-f', cfg], { stdio: ['ignore', 'ignore', 'pipe'] });
      const exited = once(child, 'exit');
      let log = '';
      child.stderr.on('data', (data) => { log += data; });
      try {
        await waitFor(() => log.includes('Server listening') || child.exitCode !== null, () => log);
        assert.equal(child.exitCode, null, log);
        const { session, events } = await startSession(port, privateKey, fingerprint);
        try {
          await waitFor(() => session.isSSHReady() || events.some((e) => e.type === 'error'), () => events);
          assert.deepEqual(events.filter((e) => e.type === 'ssh_kex').map((e) => e.algorithm), expected ? [expected] : []);
          if (expected) {
            assert.equal(session.isSSHReady(), true, JSON.stringify(events));
            assert(events.some((e) => e.type === 'debug' && e.message === 'Host key signature verification: PASS'));
            const result = await session.execCommand('echo TERNSSH_KEX_OK', 5000);
            assert.match(result.stdout, /TERNSSH_KEX_OK/);
          } else {
            assert(events.some((e) => e.type === 'error' && /No common KEX algorithm/.test(e.message)));
          }
        } finally {
          session.close();
        }
      } finally {
        child.kill();
        await exited;
      }
    });
  }
});

for (const badReply of [true, false]) {
  test(`selected hybrid KEX closes without fallback after ${badReply ? 'an invalid reply' : 'a second KEXINIT'}`, {
    skip: typeof crypto.subtle.decapsulateBits !== 'function' ? 'Requires Node.js 24.7+ with ML-KEM Web Crypto' : false,
    timeout: 10000,
  }, async (t) => {
    let connections = 0;
    let disconnectCode;
    const packetTypes = [];
    const peer = createServer(async (tcp) => {
      connections++;
      tcp.on('error', () => {});
      const parser = new SSHPacketParser();
      const packet = await SSHPacketBuilder.build(KEXInitBuilder.build(), 8, null, 0);
      tcp.write(concat(Buffer.from('SSH-2.0-TernSSH-test\r\n'), packet));
      let bannerDone = false;
      for await (let chunk of tcp) {
        if (!bannerDone) {
          const end = chunk.indexOf(10);
          if (end < 0) continue;
          bannerDone = true;
          chunk = chunk.subarray(end + 1);
        }
        parser.feed(chunk);
        for (let msg; (msg = await parser.nextPacket(8, (bytes) => bytes));) {
          const type = msg.payload[0];
          packetTypes.push(type);
          if (type === 30) {
            const payload = badReply ? concat(Uint8Array.of(31), encodeString('host'),
              encodeString(new Uint8Array(1119)), encodeString('signature')) : KEXInitBuilder.build();
            tcp.write(await SSHPacketBuilder.build(payload, 8, null, 1));
          }
          if (type === 1) disconnectCode = readUint32(msg.payload, 1);
        }
      }
    });
    peer.listen(0, loopback);
    await once(peer, 'listening');
    const { session, events } = await startSession(peer.address().port, 'unused');
    t.after(async () => {
      session.close();
      await new Promise((resolve) => peer.close(resolve));
    });
    await waitFor(() => disconnectCode !== undefined, () => ({ packetTypes, events }));
    assert.equal(connections, 1);
    assert.deepEqual(packetTypes, [20, 30, 1]);
    assert.equal(disconnectCode, 3);
    assert.equal(session.isSSHReady(), false);
    assert(events.some((e) => e.type === 'error' && /SSH 混合密钥交换失败/.test(e.message)));
    assert(!events.some((e) => e.type === 'ssh_kex'));
  });
}
