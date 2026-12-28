import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer, type TLSSocket} from 'node:tls';
import {afterAll, describe, expect, it} from 'vitest';
import {syncImapFlagsOverTls} from '../../../server';

const fixtureDir = mkdtempSync(join(tmpdir(), 'fokusmail-imap-flags-tls-'));
const certificatePath = join(fixtureDir, 'imap-flags-test-cert.pem');
const privateKeyPath = join(fixtureDir, 'imap-flags-test-key.pem');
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

async function runFlagSync(uids: string[]) {
  const sockets = new Set<TLSSocket>();
  let receivedCommands = '';
  const server = createServer({cert: certificate, key: privateKey}, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write('* OK local IMAP flags fixture ready\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      receivedCommands += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (line.startsWith('A1 LOGIN ')) {
          socket.write('A1 OK logged in\r\n');
        } else if (line.startsWith('A2 EXAMINE ')) {
          socket.write('* OK [UIDVALIDITY 98765] stable mailbox generation\r\nA2 OK examined\r\n');
        } else if (line.startsWith('A3 UID FETCH ')) {
          socket.write('* 1 FETCH (UID 42 FLAGS (\\Seen \\Flagged))\r\nA3 OK flags complete\r\n');
        } else if (line.endsWith(' LOGOUT')) {
          socket.end('* BYE logging out\r\n');
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IMAP flags fixture did not bind');
  try {
    const result = await syncImapFlagsOverTls(
      '127.0.0.1', 'imap.fokusmail.test', 993, 'user@example.test', 'fixture-password',
      'INBOX', uids, {tlsCa: certificate, timeoutMs: 1_000, socketPort: address.port}
    );
    return {result, receivedCommands};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('IMAP UIDVALIDITY flag-sync transport', () => {
  it('returns UIDVALIDITY together with flags for cached UIDs', async () => {
    const {result, receivedCommands} = await runFlagSync(['42']);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.uidValidity).toBe('98765');
    expect(result.states).toEqual([{uid: '42', isRead: true, isStarred: true, keywords: []}]);
    expect(receivedCommands).toContain('A2 EXAMINE "INBOX"');
    expect(receivedCommands).toContain('A3 UID FETCH 42 (UID FLAGS)');
  });

  it('reads UIDVALIDITY even when there are no cached UIDs and sends no FETCH', async () => {
    const {result, receivedCommands} = await runFlagSync([]);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.uidValidity).toBe('98765');
    expect(result.states).toEqual([]);
    expect(receivedCommands).toContain('A2 EXAMINE "INBOX"');
    expect(receivedCommands).not.toContain('UID FETCH');
  });
});
