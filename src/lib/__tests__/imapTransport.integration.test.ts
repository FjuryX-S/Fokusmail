import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer, type TLSSocket} from 'node:tls';
import {afterAll, describe, expect, it} from 'vitest';
import {fetchImapOverTls, syncImapFlagsOverTls} from '../../../server';

const fixtureDir = mkdtempSync(join(tmpdir(), 'fokusmail-imap-tls-'));
const certificatePath = join(fixtureDir, 'imap-test-cert.pem');
const privateKeyPath = join(fixtureDir, 'imap-test-key.pem');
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

type Scenario = 'fetch' | 'auth-reject' | 'empty' | 'disconnect' | 'timeout' | 'paging' | 'multi-fetch';

async function runImapScenario(scenario: Scenario, page = {limit: 10, offset: 0}) {
  const sockets = new Set<TLSSocket>();
  let receivedCommands = '';
  let receivedFetchCommand = '';
  const headers = 'From: sender@example.test\r\nSubject: IMAP integration test\r\n';
  const body = 'Hello from local IMAP TLS fixture.';
  const server = createServer({cert: certificate, key: privateKey}, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write('* OK local IMAP fixture ready\r\n');

    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      receivedCommands += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (line.startsWith('A1 LOGIN ')) {
          socket.write(scenario === 'auth-reject' ? 'A1 NO invalid credentials\r\n' : 'A1 OK logged in\r\n');
        } else if (line.startsWith('A2 SELECT ')) {
          socket.write('* 1 EXISTS\r\nA2 OK [UIDVALIDITY 777] selected\r\n');
        } else if (line === 'A3 UID SEARCH ALL') {
          if (scenario === 'empty') {
            socket.write('* SEARCH\r\nA3 OK search complete\r\n');
          } else if (scenario === 'disconnect') {
            socket.end();
          } else if (scenario !== 'timeout') {
            socket.write(scenario === 'paging'
              ? '* SEARCH 40 41 42\r\nA3 OK search complete\r\n'
              : scenario === 'multi-fetch'
                ? '* SEARCH 42 43\r\nA3 OK search complete\r\n'
                : '* SEARCH 42\r\nA3 OK search complete\r\n');
          }
        } else if (line.startsWith('F10 UID FETCH ')) {
          receivedFetchCommand = line;
          const headerBytes = Buffer.byteLength(headers, 'utf8');
          const bodyBytes = Buffer.byteLength(body, 'utf8');
          const fetchedUids = scenario === 'paging' ? ['41'] : scenario === 'multi-fetch' ? ['42', '43'] : ['42'];
          const responses = fetchedUids.map((fetchedUid, index) =>
            `* ${index + 1} FETCH (UID ${fetchedUid} FLAGS () BODY[HEADER.FIELDS (FROM SUBJECT)] {${headerBytes}}\r\n` +
            headers +
            ` BODY[TEXT]<0.16384> {${bodyBytes}}\r\n` +
            body +
            '\r\n)\r\n'
          );
          const response = responses.join('') + 'F10 OK fetch complete\r\n';
          // Deliberately split the response to exercise fragmented TCP delivery.
          socket.write(response.slice(0, 37));
          setTimeout(() => socket.write(response.slice(37)), 5);
        } else if (line.endsWith(' LOGOUT')) {
          socket.end('* BYE logging out\r\n');
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IMAP fixture did not bind');
  try {
    const result = await fetchImapOverTls(
      '127.0.0.1', 'imap.fokusmail.test', 993,
      'user@example.test', 'fixture-password', page.limit, page.offset, 'INBOX', 16_384, undefined,
      {tlsCa: certificate, timeoutMs: scenario === 'timeout' ? 150 : 1_000, socketPort: address.port}
    );
    return {result, receivedCommands, receivedFetchCommand};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}


async function runFlagScenario(uids: string[]) {
  const commands: string[] = [];
  const sockets = new Set<TLSSocket>();
  const server = createServer({cert: certificate, key: privateKey}, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write('* OK local IMAP flags fixture ready\\r\\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\\r\\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        commands.push(line);
        if (line.startsWith('A1 LOGIN ')) {
          socket.write('A1 OK logged in\\r\\n');
        } else if (line.startsWith('A2 EXAMINE ')) {
          socket.write('* 1 EXISTS\\r\\n* OK [UIDVALIDITY 888] selected\\r\\nA2 OK selected\\r\\n');
        } else if (line.startsWith('A3 UID FETCH ')) {
          socket.write('* 1 FETCH (UID 42 FLAGS (\\\\Seen \\\\Flagged))\\r\\nA3 OK flags complete\\r\\n');
        } else if (line === 'A99 LOGOUT') {
          socket.end('* BYE logout\\r\\n');
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IMAP flags fixture did not bind');
  try {
    const result = await syncImapFlagsOverTls(
      '127.0.0.1', 'imap.fokusmail.test', 993,
      'user@example.test', 'fixture-password', 'INBOX', uids,
      {tlsCa: certificate, timeoutMs: 1_000, socketPort: address.port}
    );
    return {result, commands};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('IMAP TLS transport integration', () => {

  it('returns UIDVALIDITY and flags from a read-only EXAMINE sequence', async () => {
    const {result, commands} = await runFlagScenario(['42']);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.uidValidity).toBe('888');
    expect(result.states).toEqual([{uid: '42', isRead: true, isStarred: true, keywords: []}]);
    expect(commands).toContain('A2 EXAMINE "INBOX"');
    expect(commands).toContain('A3 UID FETCH 42 (UID FLAGS)');
    expect(commands).not.toContain('A3 UID FETCH 42 (UID FLAGS)\\\\r\\\\n');
  });

  it('reads UIDVALIDITY even when there are no cached UIDs', async () => {
    const {result, commands} = await runFlagScenario([]);
    expect(result.ok).toBe(true);
    expect(result.uidValidity).toBe('888');
    expect(result.states).toEqual([]);
    expect(commands.some((command) => command.startsWith('A3 UID FETCH'))).toBe(false);
  });

  it('authenticates and fetches a message from a fragmented local TLS server using BODY.PEEK', async () => {
    const {result, receivedCommands, receivedFetchCommand} = await runImapScenario('fetch');
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].uid).toBe('42');
    expect(result.uidValidity).toBe('777');
    expect(result.items[0].rawHeaders).toContain('Subject: IMAP integration test');
    expect(result.items[0].rawBody).toContain('Hello from local IMAP TLS fixture.');
    expect(receivedFetchCommand).toContain('BODY.PEEK[HEADER.FIELDS');
    expect(receivedFetchCommand).toContain('BODY.PEEK[TEXT]');
    expect(receivedCommands).toContain('A3 UID SEARCH ALL');
  });

  it('returns AUTH_FAILED when the local TLS server rejects LOGIN', async () => {
    const {result, receivedCommands} = await runImapScenario('auth-reject');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('AUTH_FAILED');
    expect(receivedCommands).not.toContain('A2 SELECT');
  });

  it('returns an empty successful page without issuing FETCH when SEARCH has no UIDs', async () => {
    const {result, receivedCommands} = await runImapScenario('empty');
    expect(result.ok).toBe(true);
    expect(result.code).toBe('OK');
    expect(result.items).toEqual([]);
    expect(result.totalUids).toBe(0);
    expect(result.hasMore).toBe(false);
    expect(receivedCommands).not.toContain('UID FETCH');
  });

  it('reports an unexpected disconnect during SEARCH as a connection failure', async () => {
    const {result, receivedCommands} = await runImapScenario('disconnect');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('CONNECT_FAILED');
    expect(receivedCommands).toContain('A3 UID SEARCH ALL');
    expect(receivedCommands).not.toContain('UID FETCH');
  });

  it('times out when the server does not complete SEARCH', async () => {
    const {result, receivedCommands} = await runImapScenario('timeout');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('CONNECT_FAILED');
    expect(result.message).toContain('Zeitüberschreitung');
    expect(receivedCommands).toContain('A3 UID SEARCH ALL');
    expect(receivedCommands).not.toContain('UID FETCH');
  });

  it('collects multiple separate FETCH responses in one UID FETCH command', async () => {
    const {result, receivedFetchCommand} = await runImapScenario('multi-fetch');
    expect(result.ok).toBe(true);
    expect(result.items.map((item) => item.uid)).toEqual(['42', '43']);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].rawBody).toContain('Hello from local IMAP TLS fixture.');
    expect(result.items[1].rawHeaders).toContain('Subject: IMAP integration test');
    // FETCH UIDs are sent newest-first; returned items retain ascending order.
    expect(receivedFetchCommand).toContain('UID FETCH 43,42 ');
  });

  it('applies UID search paging offsets and reports the next page', async () => {
    const {result, receivedFetchCommand} = await runImapScenario('paging', {limit: 1, offset: 1});
    expect(result.ok).toBe(true);
    expect(result.totalUids).toBe(3);
    expect(result.items.map((item) => item.uid)).toEqual(['41']);
    expect(result.hasMore).toBe(true);
    expect(result.nextOffset).toBe(2);
    expect(receivedFetchCommand).toContain('UID FETCH 41 ');
  });

});
