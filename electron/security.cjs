'use strict';

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const ALLOWED_PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write']);
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const MAX_SECRET_LENGTH = 64 * 1024;

/**
 * Validates that an external URL uses an explicitly safe protocol
 * (https, http, or mailto) and contains no control characters.
 */
function isAllowedExternalUrl(raw) {
  if (typeof raw !== 'string') return false;
  if (CONTROL_CHAR_REGEX.test(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Returns true only when `raw` resolves to the exact local server origin.
 */
function isLocalServerUrl(raw, serverOrigin) {
  if (typeof raw !== 'string' || typeof serverOrigin !== 'string' || !serverOrigin) {
    return false;
  }
  try {
    return new URL(raw).origin === new URL(serverOrigin).origin;
  } catch {
    return false;
  }
}

/**
 * Returns true when an outgoing Chromium request targets the app's own local API.
 * Used to ensure the ephemeral desktop session token is never sent to external hosts.
 */
function isLocalApiRequest(rawUrl, serverOrigin) {
  if (!isLocalServerUrl(rawUrl, serverOrigin)) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname === '/api' || parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/**
 * Strictly allowlists Chromium runtime permissions for the local app origin only.
 */
function isAllowedPermission(permission, requestingUrl, serverOrigin) {
  if (typeof permission !== 'string' || !ALLOWED_PERMISSIONS.has(permission)) {
    return false;
  }
  return isLocalServerUrl(requestingUrl, serverOrigin);
}

/**
 * Strips control characters and caps length for OS notification/tooltip strings.
 */
function sanitizeDesktopText(raw, maxLength = 240) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1))}…`;
}

/**
 * Validates string inputs passed to Electron safeStorage IPC handlers.
 */
function isValidSecretPayload(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SECRET_LENGTH;
}

module.exports = {
  ALLOWED_EXTERNAL_PROTOCOLS,
  ALLOWED_PERMISSIONS,
  MAX_SECRET_LENGTH,
  isAllowedExternalUrl,
  isLocalServerUrl,
  isLocalApiRequest,
  isAllowedPermission,
  sanitizeDesktopText,
  isValidSecretPayload,
};
