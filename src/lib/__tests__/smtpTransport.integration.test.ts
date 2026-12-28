import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSecureContext, createServer, TLSSocket} from 'node:tls';
import {createServer as createNetServer} from 'node:net';
import {afterAll, describe, expect, it} from 'vitest';
import {sendSmtpOverTls} from '../../../server';

// Generate an ephemeral self-signed test CA/certificate. No private test key is
// committed, and the transport trusts it only through the explicit test seam.
const fixtureDir = mkdtempSync(join(tmpdir(), 'fokusmail-smtp-tls-'));
const certificatePath = join(fixtureDir, 'smtp-test-cert.pem');
const privateKeyPath = join(fixtureDir, 'smtp-test-key.pem');
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
  '-keyout', privateKeyPath,
  '-out', certificatePath,
  '-days', '2',
  '-subj', '/CN=smtp.fokusmail.test',
  '-addext', 'subjectAltName=DNS:smtp.fokusmail.test',
  '-addext', 'basicConstraints=critical,CA:TRUE',
], {stdio: 'ignore'});
const certificate = readFileSync(certificatePath);
const privateKey = readFileSync(privateKeyPath);

type Scenario = 'disconnect-before-data' | 'disconnect-after-data' | 'accept' | 'hold-after-data' | 'auth-reject' | 'recipient-reject';

async function runSmtpScenario(scenario: Scenario, timeoutMs = 1_000) {
  const sockets = new Set<TLSSocket>();
  let receivedMessage = '';
  let protocolState = 'greeting';
  let receivedCommands = '';
  let tlsServerError = '';
  const server = createServer({cert: certificate, key: privateKey}, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write('220 smtp.fokusmail.test ESMTP test\r\n');

    let buffer = '';
    let inData = false;
    socket.on('data', (chunk) => {
      receivedCommands += chunk.toString();
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            protocolState = 'terminator-received';
            if (scenario === 'disconnect-after-data') socket.destroy();
            else if (scenario === 'accept') socket.write('250 2.0.0 queued\r\n');
          } else {
            receivedMessage += line + '\r\n';
          }
          continue;
        }

        if (line.startsWith('EHLO ')) {
          protocolState = 'ehlo';
          socket.write('250-smtp.fokusmail.test\r\n250 AUTH PLAIN\r\n');
        } else if (line.startsWith('AUTH PLAIN ')) {
          protocolState = 'auth';
          socket.write(scenario === 'auth-reject' ? '535 5.7.8 invalid credentials\r\n' : '235 2.7.0 authenticated\r\n');
        } else if (line.startsWith('MAIL FROM:')) {
          protocolState = 'mail-from';
          socket.write('250 2.1.0 sender ok\r\n');
        } else if (line.startsWith('RCPT TO:')) {
          protocolState = 'rcpt';
          socket.write(scenario === 'recipient-reject' ? '550 5.1.1 recipient rejected\r\n' : '250 2.1.5 recipient ok\r\n');
        } else if (line === 'DATA') {
          if (scenario === 'disconnect-before-data') socket.destroy();
          else {
            protocolState = 'data-body';
            inData = true;
            socket.write('354 end with dot\r\n');
          }
        } else if (line === 'QUIT') {
          socket.end('221 bye\r\n');
        }
      }
    });
  });
  server.on('tlsClientError', (error) => { tlsServerError = error.message; });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SMTP test server did not bind a TCP port');

  try {
    const result = await sendSmtpOverTls({
      resolvedIp: '127.0.0.1',
      servername: 'smtp.fokusmail.test',
      port: 465,
      socketPort: address.port,
      username: 'test-user',
      password: 'test-password',
      fromEmail: 'sender@example.test',
      fromName: 'FokusMail Test',
      toEmail: 'recipient@example.test',
      cc: '',
      bcc: 'blind-copy@example.test',
      inReplyTo: '<parent@example.test>',
      references: ['<root@example.test>', '<parent@example.test>'],
      attachments: [{name: 'large-fixture.txt', mimeType: 'text/plain', contentBase64: Buffer.from('attachment-payload-'.repeat(8_000)).toString('base64')}],
      subject: 'SMTP integration test',
      body: 'Test message\n.leading dot\n..double dot',
      tlsCa: certificate,
      timeoutMs,
    });
    return {result, receivedMessage, protocolState, receivedCommands, tlsServerError};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runStartTlsRefusal() {
  let receivedCommands = '';
  const server = createNetServer((socket) => {
    socket.setEncoding('utf8');
    socket.write('220 smtp.fokusmail.test ESMTP test\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      receivedCommands += chunk;
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (line.startsWith('EHLO ')) socket.write('250-smtp.fokusmail.test\r\n250 AUTH PLAIN\r\n');
        else if (line === 'STARTTLS') socket.write('454 4.7.0 TLS temporarily unavailable\r\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SMTP STARTTLS test server did not bind a TCP port');
  try {
    const result = await sendSmtpOverTls({
      resolvedIp: '127.0.0.1',
      servername: 'smtp.fokusmail.test',
      port: 587,
      socketPort: address.port,
      username: 'test-user',
      password: 'test-password',
      fromEmail: 'sender@example.test',
      fromName: 'FokusMail Test',
      toEmail: 'recipient@example.test',
      cc: '',
      subject: 'STARTTLS refusal test',
      body: 'Must not be sent in cleartext',
      timeoutMs: 1_000,
    });
    return {result, receivedCommands};
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}


async function runStartTlsSuccess() {
  let plaintextCommands = '';
  let encryptedCommands = '';
  let receivedMessage = '';
  const sockets = new Set<TLSSocket>();
  const server = createNetServer((plainSocket) => {
    plainSocket.setEncoding('utf8');
    plainSocket.write('220 smtp.fokusmail.test ESMTP test\\r\\n');
    let plainBuffer = '';
    const onPlainData = (chunk: string) => {
      plaintextCommands += chunk;
      plainBuffer += chunk;
      let end: number;
      while ((end = plainBuffer.indexOf('\\r\\n')) !== -1) {
        const line = plainBuffer.slice(0, end);
        plainBuffer = plainBuffer.slice(end + 2);
        if (line.startsWith('EHLO ')) {
          plainSocket.write('250-smtp.fokusmail.test\\r\\n250-STARTTLS\\r\\n250 AUTH PLAIN\\r\\n');
        } else if (line === 'STARTTLS') {
          plainSocket.write('220 2.0.0 Ready to start TLS\\r\\n', () => {
            plainSocket.removeListener('data', onPlainData);
            // TLS must wrap the raw byte stream, not the plaintext SMTP UTF-8 decoder.
            plainSocket.setEncoding(null);
            const secureSocket = new TLSSocket(plainSocket, {
              isServer: true,
              secureContext: createSecureContext({key: privateKey, cert: certificate}),
            });
            sockets.add(secureSocket);
            secureSocket.on('close', () => sockets.delete(secureSocket));
            secureSocket.setEncoding('utf8');
            let secureBuffer = '';
            let inData = false;
            secureSocket.on('data', (secureChunk) => {
              encryptedCommands += secureChunk.toString();
              secureBuffer += secureChunk.toString();
              let secureEnd: number;
              while ((secureEnd = secureBuffer.indexOf('\\r\\n')) !== -1) {
                const secureLine = secureBuffer.slice(0, secureEnd);
                secureBuffer = secureBuffer.slice(secureEnd + 2);
                if (inData) {
                  if (secureLine === '.') {
                    inData = false;
                    secureSocket.write('250 2.0.0 queued\\r\\n');
                  } else {
                    receivedMessage += secureLine + '\\r\\n';
                  }
                } else if (secureLine.startsWith('EHLO ')) {
                  secureSocket.write('250-smtp.fokusmail.test\\r\\n250 AUTH PLAIN\\r\\n');
                } else if (secureLine.startsWith('AUTH PLAIN ')) {
                  secureSocket.write('235 2.7.0 authenticated\\r\\n');
                } else if (secureLine.startsWith('MAIL FROM:')) {
                  secureSocket.write('250 2.1.0 sender ok\\r\\n');
                } else if (secureLine.startsWith('RCPT TO:')) {
                  secureSocket.write('250 2.1.5 recipient ok\\r\\n');
                } else if (secureLine === 'DATA') {
                  inData = true;
                  secureSocket.write('354 end with dot\\r\\n');
                } else if (secureLine === 'QUIT') {
                  secureSocket.end('221 bye\\r\\n');
                }
              }
            });
          });
        }
      }
    };
    plainSocket.on('data', onPlainData);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SMTP STARTTLS test server did not bind a TCP port');
  try {
    const result = await sendSmtpOverTls({
      resolvedIp: '127.0.0.1',
      servername: 'smtp.fokusmail.test',
      port: 587,
      socketPort: address.port,
      username: 'test-user',
      password: 'test-password',
      fromEmail: 'sender@example.test',
      fromName: 'FokusMail STARTTLS Test',
      toEmail: 'recipient@example.test',
      cc: '',
      subject: 'STARTTLS success test',
      body: 'This message must be sent only after TLS is active.',
      tlsCa: certificate,
      timeoutMs: 2_000,
    });
    return {result, plaintextCommands, encryptedCommands, receivedMessage};
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

afterAll(() => {
  rmSync(fixtureDir, {recursive: true, force: true});
});

describe('SMTP TLS transport integration', () => {
  it('upgrades with STARTTLS before AUTH and sends the message only inside TLS', async () => {
    const {result, plaintextCommands, encryptedCommands, receivedMessage} = await runStartTlsSuccess();
    expect(result).toMatchObject({ok: true, code: 'OK'});
    expect(plaintextCommands).toContain('EHLO fokusmail.local');
    expect(plaintextCommands).toContain('STARTTLS');
    expect(plaintextCommands).not.toContain('AUTH PLAIN');
    expect(plaintextCommands).not.toContain('MAIL FROM:');
    expect(encryptedCommands).toContain('EHLO fokusmail.local');
    expect(encryptedCommands).toContain('AUTH PLAIN ');
    expect(encryptedCommands).toContain('MAIL FROM:<sender@example.test>');
    expect(receivedMessage).toContain('Subject: STARTTLS success test');
    expect(receivedMessage).toContain('This message must be sent only after TLS is active.');
  });

  it('refuses to send credentials or message when mandatory STARTTLS is rejected', async () => {
    const {result, receivedCommands} = await runStartTlsRefusal();
    expect(result.ok).toBe(false);
    expect(result.code).toBe('CONNECT_FAILED');
    expect(receivedCommands).toContain('EHLO fokusmail.local');
    expect(receivedCommands).toContain('STARTTLS');
    expect(receivedCommands).not.toContain('AUTH PLAIN');
    expect(receivedCommands).not.toContain('MAIL FROM:');
  });


  it('returns AUTH_FAILED when the SMTP server rejects credentials', async () => {
    const {result, receivedCommands} = await runSmtpScenario('auth-reject');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('AUTH_FAILED');
    expect(receivedCommands).not.toContain('MAIL FROM:');
    expect(receivedCommands).not.toContain('DATA\r\n');
  });

  it('stops before DATA when the SMTP server rejects a recipient', async () => {
    const {result, receivedCommands} = await runSmtpScenario('recipient-reject');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('CONNECT_FAILED');
    expect(receivedCommands).toContain('RCPT TO:<recipient@example.test>');
    expect(receivedCommands).not.toContain('DATA\r\n');
  });

  it('returns CONNECT_FAILED when the server disconnects before DATA is accepted', async () => {
    const {result} = await runSmtpScenario('disconnect-before-data');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('CONNECT_FAILED');
  });

  it('returns DELIVERY_UNKNOWN when the server disconnects after the DATA terminator', async () => {
    const {result, protocolState, receivedMessage, receivedCommands, tlsServerError} = await runSmtpScenario('disconnect-after-data');
    expect(result.ok, `${JSON.stringify(result)}; server=${protocolState}; data=${receivedMessage}; commands=${receivedCommands}; tls=${tlsServerError}; commands=${receivedCommands}; tls=${tlsServerError}; commands=${receivedCommands}; tls=${tlsServerError}`).toBe(false);
    expect(result.code, `${JSON.stringify(result)}; server=${protocolState}; data=${receivedMessage}`).toBe('DELIVERY_UNKNOWN');
  });

  it('returns success only after the final SMTP 250 response', async () => {
    const {result, receivedMessage, protocolState, receivedCommands, tlsServerError} = await runSmtpScenario('accept');
    expect(result, `${JSON.stringify(result)}; server=${protocolState}; data=${receivedMessage}`).toMatchObject({ok: true, code: 'OK'});
    expect(receivedMessage).toContain('Subject: SMTP integration test');
    expect(receivedMessage).toContain('In-Reply-To: <parent@example.test>');
    expect(receivedMessage).toContain('References: <root@example.test> <parent@example.test>');
    expect(receivedMessage).toContain('filename=\"large-fixture.txt\"');
    expect(receivedMessage).toContain(Buffer.from('attachment-payload-'.repeat(8_000)).toString('base64').slice(0, 60));
    expect(receivedMessage).toContain('\r\n..leading dot\r\n...double dot');
    expect(receivedMessage).not.toMatch(/^Bcc:/im);
    expect(receivedCommands).toContain('RCPT TO:<blind-copy@example.test>');
  });

  it('returns DELIVERY_UNKNOWN when the final response times out after DATA', async () => {
    const {result, protocolState, receivedMessage, receivedCommands, tlsServerError} = await runSmtpScenario('hold-after-data', 100);
    expect(result.ok, `${JSON.stringify(result)}; server=${protocolState}; data=${receivedMessage}`).toBe(false);
    expect(result.code, `${JSON.stringify(result)}; server=${protocolState}; data=${receivedMessage}`).toBe('DELIVERY_UNKNOWN');
  });
});
