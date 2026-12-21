/**
 * Parser for untagged IMAP LIST responses (RFC 3501 §7.2.2), shared by the Node server.
 * Example: `* LIST (\HasNoChildren \Sent) "/" "[Gmail]/Sent Mail"`
 */

export interface ListedFolder {
  path: string;
  delimiter: string | null;
  attributes: string[];
}

const LIST_LINE_REGEX =
  /^\*\s+LIST\s+\(([^)]*)\)\s+(?:NIL|"((?:[^"\\]|\\.)*)")\s+(?:"((?:[^"\\]|\\.)*)"|(\S+))\s*$/i;

const CONTROL_CHARS = /[\r\n\0\x01-\x1f\x7f]/;

function unescapeImapQuoted(value: string): string {
  return value.replace(/\\(["\\])/g, '$1');
}

/** Returns the folder described by a LIST line, or null if the line is not a usable folder. */
export function parseImapListLine(line: string): ListedFolder | null {
  const m = LIST_LINE_REGEX.exec(line);
  if (!m) return null;
  const path = m[3] !== undefined ? unescapeImapQuoted(m[3]) : m[4];
  if (!path || path.length > 255 || CONTROL_CHARS.test(path)) return null;
  // Names sent as IMAP literals ("{n}") are not supported
  if (path.startsWith('{') && path.endsWith('}')) return null;
  return {
    path,
    delimiter: m[2] !== undefined ? unescapeImapQuoted(m[2]) : null,
    attributes: m[1].split(/\s+/).filter(Boolean),
  };
}
