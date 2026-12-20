import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import {fileURLToPath} from 'node:url';
import express, {type NextFunction, type Request, type Response} from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const CONTROL_CHAR_REGEX = /[\r\n\0\x01-\x1f\x7f]/;

// Strictly permit only encrypted mail ports to prevent port scanning or plaintext auth.
const ALLOWED_IMAP_TLS_PORTS = new Set([993]);
const ALLOWED_SMTP_TLS_PORTS = new Set([465, 587]);

// Lightweight per-IP rate limiter (max 8 IMAP login checks / 60s)
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 8;
const rateBuckets = new Map<string, {count: number; resetAt: number}>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(ip, {count: 1, resetAt: now + RATE_WINDOW_MS});
    // Opportunistic cleanup to keep memory tiny
    if (rateBuckets.size > 500) {
      for (const [k, v] of rateBuckets) {
        if (now >= v.resetAt) rateBuckets.delete(k);
      }
    }
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX_REQUESTS;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrReservedIpv4(ip);
  if (ver === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
    }
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function isBlockedHostname(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    !HOSTNAME_REGEX.test(lower)
  );
}

function escapeImapQuoted(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function isSameOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) {
    // Require custom header when Origin is absent
    return req.headers['x-requested-with'] === 'FokusMail';
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const host = String(req.headers.host || '').trim().toLowerCase();
    return originHost === host || (forwardedHost !== '' && originHost === forwardedHost);
  } catch {
    return false;
  }
}

interface ImapCheckOutcome {
  ok: boolean;
  code: 'OK' | 'AUTH_FAILED' | 'CONNECT_FAILED';
  message: string;
  inboxTotal?: number;
  inboxUnseen?: number;
}

/**
 * Performs a stateless, pinned-IP TLS IMAP LOGIN verification, optionally reads
 * INBOX message counts, and immediately sends LOGOUT. Never logs credentials.
 */
async function verifyImapOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string
): Promise<ImapCheckOutcome> {
  return new Promise<ImapCheckOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'status' | 'logout' = 'greeting';
    let inboxTotal: number | undefined;
    let inboxUnseen: number | undefined;

    const finish = (outcome: ImapCheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A9 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port,
      servername, // strict SNI + cert hostname match against validated DNS name
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum IMAP-Server.',
      });
    }, 8_500);

    socket.on('secureConnect', () => {
      // Wait for IMAP server greeting (* OK ...)
    });

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 64_000) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'Unerwartete Antwortgröße vom IMAP-Server.',
        });
        return;
      }

      let nlIdx: number;
      while ((nlIdx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 2);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            const cmd = `A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`;
            socket.write(cmd);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message: 'Der IMAP-Server hat die Verbindung abgelehnt.',
            });
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'status';
            socket.write('A2 STATUS INBOX (MESSAGES UNSEEN)\r\n');
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({
              ok: false,
              code: 'AUTH_FAILED',
              message:
                'Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bei 2FA ein App-Passwort verwenden).',
            });
            return;
          }
        } else if (stage === 'status') {
          if (/^\*\s+STATUS\b/i.test(line)) {
            const msgMatch = /MESSAGES\s+(\d+)/i.exec(line);
            const unseenMatch = /UNSEEN\s+(\d+)/i.exec(line);
            if (msgMatch) inboxTotal = Number(msgMatch[1]);
            if (unseenMatch) inboxUnseen = Number(unseenMatch[1]);
          } else if (/^A2\s+(OK|NO|BAD)\b/i.test(line)) {
            stage = 'logout';
            finish({
              ok: true,
              code: 'OK',
              message: 'Verschlüsselte IMAP-Anmeldung (TLS) erfolgreich bestätigt.',
              inboxTotal,
              inboxUnseen,
            });
            return;
          }
        }
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || err.code === 'CERT_HAS_EXPIRED' || err.code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'TLS-Zertifikat des Mailservers ist ungültig oder nicht vertrauenswürdig.',
        });
        return;
      }
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum IMAP-Server fehlgeschlagen. Prüfe Hostnamen und Port 993.',
      });
    });

    socket.on('end', () => {
      if (!settled) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.',
        });
      }
    });
  });
}

/**
 * Performs a stateless, pinned-IP SMTP TLS verification (implicit SSL/TLS on 465
 * or mandatory STARTTLS upgrade on 587 BEFORE any credentials are transmitted).
 * Never logs usernames, passwords, base64 tokens, or raw server output.
 */
async function verifySmtpOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string
): Promise<ImapCheckOutcome> {
  return new Promise<ImapCheckOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'ehlo_plain' | 'starttls' | 'ehlo_tls' | 'auth' =
      port === 587 ? 'greeting' : 'greeting';
    let tlsUpgraded = port === 465;
    let activeSocket: net.Socket | tls.TLSSocket;

    const finish = (outcome: ImapCheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (activeSocket && !activeSocket.destroyed) {
          activeSocket.write('QUIT\r\n');
          activeSocket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
      }, 150);
      resolve(outcome);
    };

    const sendAuthPlain = () => {
      if (!tlsUpgraded) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'SMTP-Anmeldung abgebrochen: TLS-Verschlüsselung nicht aktiv.',
        });
        return;
      }
      const token = Buffer.from(`\0${username}\0${password}`, 'utf8').toString('base64');
      stage = 'auth';
      activeSocket.write(`AUTH PLAIN ${token}\r\n`);
    };

    const attachDataHandler = (sock: net.Socket | tls.TLSSocket) => {
      sock.on('data', (chunk: Buffer) => {
        if (settled) return;
        buffer += chunk.toString('utf8');
        if (buffer.length > 64_000) {
          finish({
            ok: false,
            code: 'CONNECT_FAILED',
            message: 'Unerwartete Antwortgröße vom SMTP-Server.',
          });
          return;
        }

        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 2);
          // Skip intermediate multi-line SMTP responses (e.g. "250-...")
          if (/^\d{3}-/.test(line)) continue;
          const codeMatch = /^(\d{3})\s/.exec(line);
          if (!codeMatch) continue;
          const code = Number(codeMatch[1]);

          if (stage === 'greeting') {
            if (code !== 220) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'Der SMTP-Server hat die Verbindung abgelehnt.',
              });
              return;
            }
            if (port === 587 && !tlsUpgraded) {
              stage = 'ehlo_plain';
              sock.write('EHLO fokusmail.local\r\n');
            } else {
              stage = 'ehlo_tls';
              sock.write('EHLO fokusmail.local\r\n');
            }
          } else if (stage === 'ehlo_plain') {
            if (code !== 250) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'SMTP-EHLO vor STARTTLS fehlgeschlagen.',
              });
              return;
            }
            stage = 'starttls';
            sock.write('STARTTLS\r\n');
          } else if (stage === 'starttls') {
            if (code !== 220) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'Der SMTP-Server unterstützt kein verpflichtendes STARTTLS.',
              });
              return;
            }
            buffer = '';
            const plainSock = activeSocket;
            plainSock.removeAllListeners('data');
            plainSock.removeAllListeners('end');
            const tlsSock = tls.connect({
              socket: plainSock,
              servername,
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
            });
            activeSocket = tlsSock;
            tlsUpgraded = true;
            stage = 'ehlo_tls';
            attachDataHandler(tlsSock);
            tlsSock.on('error', handleTlsError);
            tlsSock.on('secureConnect', () => {
              tlsSock.write('EHLO fokusmail.local\r\n');
            });
            return;
          } else if (stage === 'ehlo_tls') {
            if (code !== 250) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'SMTP-EHLO über TLS fehlgeschlagen.',
              });
              return;
            }
            sendAuthPlain();
          } else if (stage === 'auth') {
            if (code === 235) {
              finish({
                ok: true,
                code: 'OK',
                message: 'Verschlüsselte SMTP-Anmeldung (TLS) erfolgreich bestätigt.',
              });
              return;
            }
            if (code === 535 || code === 534 || code === 530) {
              finish({
                ok: false,
                code: 'AUTH_FAILED',
                message:
                  'SMTP-Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bzw. App-Passwort).',
              });
              return;
            }
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message: `SMTP-Authentifizierung nicht abgeschlossen (Code ${code}).`,
            });
            return;
          }
        }
      });

      sock.on('end', () => {
        if (!settled) {
          finish({
            ok: false,
            code: 'CONNECT_FAILED',
            message: 'Der SMTP-Server hat die Verbindung unerwartet beendet.',
          });
        }
      });
    };

    const handleTlsError = (err: NodeJS.ErrnoException) => {
      if (
        err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
        err.code === 'CERT_HAS_EXPIRED' ||
        err.code === 'ERR_TLS_CERT_ALTNAME_INVALID'
      ) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'TLS-Zertifikat des SMTP-Servers ist ungültig oder nicht vertrauenswürdig.',
        });
        return;
      }
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum SMTP-Server fehlgeschlagen. Prüfe Hostnamen und Port (465/587).',
      });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum SMTP-Server.',
      });
    }, 8_500);

    if (port === 465) {
      activeSocket = tls.connect({
        host: resolvedIp,
        port,
        servername,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
      });
    } else {
      activeSocket = net.connect({host: resolvedIp, port});
    }

    activeSocket.on('error', handleTlsError);
    attachDataHandler(activeSocket);
  });
}

async function resolvePublicMailHost(
  host: string
): Promise<{ok: true; ip: string} | {ok: false; code: string; message: string}> {
  try {
    const addresses = await dns.lookup(host, {all: true, verbatim: true});
    if (!addresses.length) {
      return {ok: false, code: 'DNS_FAILED', message: 'Der Mailserver konnte nicht per DNS aufgelöst werden.'};
    }
    for (const entry of addresses) {
      if (isPrivateOrReservedIp(entry.address)) {
        return {
          ok: false,
          code: 'BLOCKED_IP',
          message: 'Der angegebene Hostname verweist auf eine nicht erlaubte interne Adresse.',
        };
      }
    }
    return {ok: true, ip: addresses[0].address};
  } catch {
    return {ok: false, code: 'DNS_FAILED', message: 'Der Mailserver konnte nicht per DNS aufgelöst werden.'};
  }
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Strict security headers on all server responses
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.json({limit: '4kb'}));
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ok: false, code: 'BAD_JSON', message: 'Ungültiges Anfrageformat.'});
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ok: true});
  });

  app.post('/api/imap/verify', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anmeldeversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (
      !imapHost ||
      isBlockedHostname(imapHost) ||
      CONTROL_CHAR_REGEX.test(imapHost)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_HOST',
        message: 'Ungültiger oder blockierter IMAP-Server-Hostname.',
      });
      return;
    }

    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_PORT',
        message: 'Aus Sicherheitsgründen wird für den Live-Login nur IMAP SSL/TLS über Port 993 unterstützt.',
      });
      return;
    }

    if (
      !username ||
      username.length > 254 ||
      CONTROL_CHAR_REGEX.test(username) ||
      !password ||
      password.length > 256 ||
      CONTROL_CHAR_REGEX.test(password)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.',
      });
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await verifyImapOverTls(dnsResult.ip, imapHost, imapPort, username, password);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
        inboxTotal: result.inboxTotal,
        inboxUnseen: result.inboxUnseen,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({
      ok: false,
      code: result.code,
      message: result.message,
    });
  });

  app.post('/api/smtp/verify', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anmeldeversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const smtpHost = typeof body.smtpHost === 'string' ? body.smtpHost.trim().toLowerCase() : '';
    const smtpPort = Number(body.smtpPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!smtpHost || isBlockedHostname(smtpHost) || CONTROL_CHAR_REGEX.test(smtpHost)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_HOST',
        message: 'Ungültiger oder blockierter SMTP-Server-Hostname.',
      });
      return;
    }

    if (!Number.isInteger(smtpPort) || !ALLOWED_SMTP_TLS_PORTS.has(smtpPort)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_PORT',
        message: 'Aus Sicherheitsgründen werden für SMTP nur Port 465 (SSL/TLS) und Port 587 (STARTTLS) unterstützt.',
      });
      return;
    }

    if (
      !username ||
      username.length > 254 ||
      CONTROL_CHAR_REGEX.test(username) ||
      !password ||
      password.length > 256 ||
      CONTROL_CHAR_REGEX.test(password)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.',
      });
      return;
    }

    const dnsResult = await resolvePublicMailHost(smtpHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await verifySmtpOverTls(dnsResult.ip, smtpHost, smtpPort, username, password);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({
      ok: false,
      code: result.code,
      message: result.message,
    });
  });

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FokusMail server running on http://localhost:${PORT}`);
  });
}

void createApp();
