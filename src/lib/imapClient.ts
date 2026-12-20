import {Capacitor} from '@capacitor/core';
import {isEncryptionSupported, loadEncrypted, saveEncrypted} from './secureStorage';

const CREDS_VAULT_KEY = 'creds_v1';

export interface StoredAccountCredential {
  username: string;
  password: string;
  updatedAt: string;
}

type CredentialsMap = Record<string, StoredAccountCredential>;

export interface ImapVerifyRequest {
  imapHost: string;
  imapPort: number;
  username: string;
  password: string;
}

export interface ImapVerifyResponse {
  ok: boolean;
  status: 'verified' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  inboxTotal?: number;
  inboxUnseen?: number;
}

/**
 * Calls the same-origin TLS IMAP verification endpoint.
 * Never persists passwords on the server and never logs credentials.
 */
export async function verifyImapLogin(
  req: ImapVerifyRequest
): Promise<ImapVerifyResponse> {
  // Standalone Capacitor WebView has no local Express backend attached.
  if (Capacitor.isNativePlatform()) {
    return {
      ok: false,
      status: 'offline_no_server',
      message:
        'In der eigenständigen Android-App steht aktuell kein Live-Sync-Server bereit. Du kannst die Zugangsdaten verschlüsselt lokal speichern, sie werden dabei aber nicht live beim Mailserver geprüft.',
    };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch('/api/imap/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message:
          'Kein IMAP-Prüfserver unter dieser Adresse erreichbar. Du kannst die Anmeldung trotzdem verschlüsselt auf diesem Gerät sichern.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      inboxTotal?: number;
      inboxUnseen?: number;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'verified',
        message: data.message || 'TLS-Login erfolgreich bestätigt.',
        inboxTotal: typeof data.inboxTotal === 'number' ? data.inboxTotal : undefined,
        inboxUnseen: typeof data.inboxUnseen === 'number' ? data.inboxUnseen : undefined,
      };
    }

    if (res.status === 401 || data.code === 'AUTH_FAILED') {
      return {
        ok: false,
        status: 'auth_failed',
        message:
          data.message ||
          'Anmeldung fehlgeschlagen. Bitte prüfe Benutzername und Passwort (bzw. App-Passwort).',
      };
    }

    return {
      ok: false,
      status: 'server_error',
      message:
        data.message ||
        'Der IMAP-Server konnte nicht sicher erreicht werden. Prüfe Hostnamen, Port (993) und TLS.',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum IMAP-Server.',
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message:
        'Keine Verbindung zum lokalen Prüfserver möglich. Du kannst die Zugangsdaten verschlüsselt lokal speichern.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface SmtpVerifyRequest {
  smtpHost: string;
  smtpPort: number;
  username: string;
  password: string;
}

export async function verifySmtpLogin(
  req: SmtpVerifyRequest
): Promise<ImapVerifyResponse> {
  if (Capacitor.isNativePlatform()) {
    return {
      ok: false,
      status: 'offline_no_server',
      message:
        'In der eigenständigen Android-App steht aktuell kein Live-SMTP-Prüfserver bereit.',
    };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch('/api/smtp/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify({
        smtpHost: req.smtpHost,
        smtpPort: req.smtpPort,
        username: req.username,
        password: req.password,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message: 'Kein SMTP-Prüfserver unter dieser Adresse erreichbar.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'verified',
        message: data.message || 'TLS-SMTP-Login erfolgreich bestätigt.',
      };
    }

    if (res.status === 401 || data.code === 'AUTH_FAILED') {
      return {
        ok: false,
        status: 'auth_failed',
        message:
          data.message ||
          'SMTP-Anmeldung fehlgeschlagen. Bitte prüfe Benutzername und Passwort.',
      };
    }

    return {
      ok: false,
      status: 'server_error',
      message:
        data.message ||
        'Der SMTP-Server konnte nicht sicher erreicht werden. Prüfe Hostnamen und Port (465/587).',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum SMTP-Server.',
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum lokalen Prüfserver möglich.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Persists credentials exclusively inside the non-extractable AES-256-GCM vault.
 */
export async function saveAccountCredentials(
  accountId: string,
  username: string,
  password: string
): Promise<boolean> {
  if (!isEncryptionSupported()) {
    return false;
  }
  const existing = (await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY)) || {};
  const next: CredentialsMap = {
    ...existing,
    [accountId]: {
      username,
      password,
      updatedAt: new Date().toISOString(),
    },
  };
  await saveEncrypted(CREDS_VAULT_KEY, next);
  return true;
}

export async function loadAccountCredentials(
  accountId: string
): Promise<StoredAccountCredential | null> {
  const existing = await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY);
  return existing?.[accountId] || null;
}

export async function deleteAccountCredentials(accountId: string): Promise<void> {
  const existing = await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY);
  if (!existing || !(accountId in existing)) return;
  const next = {...existing};
  delete next[accountId];
  await saveEncrypted(CREDS_VAULT_KEY, next);
}
