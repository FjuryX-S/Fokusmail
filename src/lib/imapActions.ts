/**
 * Write-back of local changes to the IMAP server.
 *
 * Pure helpers shared by the web server (server.ts), the client and the tests.
 * The native Android plugin implements the same command sequence in Java.
 */

export type ServerAction =
  | {op: 'flags'; uid: string; seen?: boolean; flagged?: boolean}
  | {op: 'move'; uid: string; dest: string}
  | {op: 'delete'; uid: string};

export interface ServerActionResult {
  uid: string;
  ok: boolean;
  /** Present after a move when the server reported the new UID (COPYUID). */
  newUid?: string;
  /** 'NOT_FOUND' = message no longer exists there (do not retry). */
  code?: 'OK' | 'NOT_FOUND' | 'FAILED';
}

export const MAX_ACTIONS_PER_REQUEST = 200;
const CONTROL_CHARS = /[\r\n\0\x01-\x1f\x7f]/;

export function isValidMailboxPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !CONTROL_CHARS.test(value)
  );
}

/** Validates untrusted input; returns null if anything is malformed. */
export function sanitizeActions(raw: unknown): ServerAction[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ACTIONS_PER_REQUEST) {
    return null;
  }
  const out: ServerAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const a = item as Record<string, unknown>;
    if (typeof a.uid !== 'string' || !/^\d{1,10}$/.test(a.uid)) return null;
    if (a.op === 'flags') {
      const seen = typeof a.seen === 'boolean' ? a.seen : undefined;
      const flagged = typeof a.flagged === 'boolean' ? a.flagged : undefined;
      if (seen === undefined && flagged === undefined) return null;
      out.push({op: 'flags', uid: a.uid, seen, flagged});
    } else if (a.op === 'move') {
      if (!isValidMailboxPath(a.dest)) return null;
      out.push({op: 'move', uid: a.uid, dest: a.dest});
    } else if (a.op === 'delete') {
      out.push({op: 'delete', uid: a.uid});
    } else {
      return null;
    }
  }
  return out;
}

export function quoteImap(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface ImapCaps {
  move: boolean;
  uidplus: boolean;
}

export function parseCapabilities(line: string): ImapCaps {
  const upper = line.toUpperCase();
  return {
    move: /\bMOVE\b/.test(upper),
    uidplus: /\bUIDPLUS\b/.test(upper),
  };
}

/** Commands (without tag) that perform one action in the already selected mailbox. */
export function buildActionCommands(action: ServerAction, caps: ImapCaps): string[] {
  switch (action.op) {
    case 'flags': {
      const cmds: string[] = [];
      if (action.seen !== undefined) {
        cmds.push(`UID STORE ${action.uid} ${action.seen ? '+' : '-'}FLAGS.SILENT (\\Seen)`);
      }
      if (action.flagged !== undefined) {
        cmds.push(`UID STORE ${action.uid} ${action.flagged ? '+' : '-'}FLAGS.SILENT (\\Flagged)`);
      }
      return cmds;
    }
    case 'move': {
      if (caps.move) return [`UID MOVE ${action.uid} ${quoteImap(action.dest)}`];
      const cmds = [
        `UID COPY ${action.uid} ${quoteImap(action.dest)}`,
        `UID STORE ${action.uid} +FLAGS.SILENT (\\Deleted)`,
      ];
      // Without UIDPLUS a plain EXPUNGE would also remove other users' \\Deleted mails -> skip it.
      if (caps.uidplus) cmds.push(`UID EXPUNGE ${action.uid}`);
      return cmds;
    }
    case 'delete': {
      const cmds = [`UID STORE ${action.uid} +FLAGS.SILENT (\\Deleted)`];
      // Without UIDPLUS a plain EXPUNGE would also remove other users' \\Deleted mails -> skip it.
      if (caps.uidplus) cmds.push(`UID EXPUNGE ${action.uid}`);
      return cmds;
    }
    default:
      return [];
  }
}

/** Extracts the new UID from `[COPYUID <validity> <src> <dst>]` (single-message case). */
export function parseCopyUid(line: string): string | undefined {
  const m = /\[COPYUID\s+\d+\s+\d+\s+(\d+)\]/i.exec(line);
  return m ? m[1] : undefined;
}

/** True for server answers that mean "this message does not exist (any more)". */
export function looksLikeNotFound(line: string): boolean {
  return /\b(NONEXISTENT|no such message|not found|invalid messageset|no matching messages)\b/i.test(line);
}
