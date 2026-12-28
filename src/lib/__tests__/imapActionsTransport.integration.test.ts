import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer, type TLSSocket} from 'node:tls';
import {afterAll, describe, expect, it} from 'vitest';
import {applyImapActionsOverTls} from '../../../server';
import type {ServerAction} from '../imapActions';

const fixtureDir = mkdtempSync(join(tmpdir(), 'fokusmail-imap-actions-'));
const certificatePath = join(fixtureDir, 'imap-actions-cert.pem');
const privateKeyPath = join(fixtureDir, 'imap-actions-key.pem');
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
  '-keyout', privateKeyPath,
  '-out', certificatePath,
  '-days', '2',
  '-subj', '/CN=imap.fokusmail.test',
  '-addext', 'subjectAltName=DNS:imap.fokusmail.test',
  '-addext', 'basicConstraints=critical,CA:TRUE',
], {stdio: 'ignore'});
const certificate = readFileSync(certificatePath);
const privateKey = readFileSync(privateKeyPath);

afterAll(() => rmSync(fixtureDir, {recursive: true, force: true}));

async function runActionScenario(capabilities: string, actions: ServerAction[]) {
  const commands: string[] = [];
  const sockets = new Set<TLSSocket>();
  const server = createServer({cert: certificate, key: privateKey}, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write('* OK local IMAP action fixture ready\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        commands.push(line);
        const match = /^(B\\d+) (.+)$/.exec(line);
        if (!match) continue;
        const [, tag, command] = match;
        if (command === 'CAPABILITY') {
          socket.write(`* CAPABILITY IMAP4rev1 ${capabilities}\r\n${tag} OK capability complete\r\n`);
        } else {
          socket.write(`${tag} OK command complete\r\n`);
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IMAP action fixture did not bind');
  try {
    const result = await applyImapActionsOverTls(
      '127.0.0.1', 'imap.fokusmail.test', 993,
      'user@example.test', 'fixture-password', 'INBOX', actions,
      {tlsCa: certificate, timeoutMs: 1_000, socketPort: address.port}
    );
    return {result, commands};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('IMAP action TLS transport integration', () => {
  it('uses UID MOVE when the server advertises MOVE, even without UIDPLUS', async () => {
    const {result, commands} = await runActionScenario('MOVE', [
      {op: 'move', uid: '17', dest: 'Archive'},
    ]);
    expect(result.ok).toBe(true);
    expect(result.results).toEqual([{uid: '17', ok: true, newUid: undefined, code: 'OK'}]);
    expect(commands).toContain('B4 UID MOVE 17 "Archive"');
    expect(commands.some((command) => /UID COPY|UID STORE|EXPUNGE/.test(command))).toBe(false);
  });

  it('uses COPY then marks only the source Deleted when MOVE and UIDPLUS are unavailable', async () => {
    const {result, commands} = await runActionScenario('IMAP4rev1', [
      {op: 'move', uid: '18', dest: 'Archive'},
    ]);
    expect(result.ok).toBe(true);
    expect(result.results[0]).toMatchObject({uid: '18', ok: true, code: 'OK'});
    expect(commands).toContain('B4 UID COPY 18 "Archive"');
    expect(commands).toContain('B5 UID STORE 18 +FLAGS.SILENT (\\Deleted)');
    expect(commands.some((command) => /EXPUNGE/.test(command))).toBe(false);
  });

  it('uses UID EXPUNGE only when UIDPLUS is advertised for the COPY fallback', async () => {
    const {result, commands} = await runActionScenario('IMAP4rev1 UIDPLUS', [
      {op: 'move', uid: '19', dest: 'Archive'},
    ]);
    expect(result.ok).toBe(true);
    expect(commands).toContain('B4 UID COPY 19 "Archive"');
    expect(commands).toContain('B5 UID STORE 19 +FLAGS.SILENT (\\Deleted)');
    expect(commands).toContain('B6 UID EXPUNGE 19');
    expect(commands).not.toContain('B6 EXPUNGE');
  });
});
