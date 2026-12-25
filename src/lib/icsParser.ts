/**
 * Parser für iCalendar-Anhänge (`text/calendar` / `.ics`).
 * Extrahiert Termindetails, formatiert Zeitfenster für die Leseansicht und baut RSVP-Antworten.
 */
export interface ParsedCalendarEvent {
  uid: string;
  summary: string;
  startIso: string;
  endIso?: string;
  allDay: boolean;
  location?: string;
  description?: string;
  organizer?: string;
  status?: string;
  method?: string;
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function unfoldIcsLines(raw: string): string[] {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');
}

function parseIcsDate(rawValue: string): {iso: string; allDay: boolean} | null {
  const clean = rawValue.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(clean);
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (Number.isNaN(dt.getTime())) return null;
    return {iso: dt.toISOString(), allDay: true};
  }
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(clean);
  if (!dtMatch) return null;
  const [, y, m, d, hh, mm, ss, z] = dtMatch;
  const dt = z
    ? new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)))
    : new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  if (Number.isNaN(dt.getTime())) return null;
  return {iso: dt.toISOString(), allDay: false};
}

/** Parses `VEVENT` entries from an RFC 5545 `.ics` string safely without executing or rendering HTML. */
export function parseIcsEvents(rawIcs: string): ParsedCalendarEvent[] {
  if (!rawIcs || !rawIcs.includes('BEGIN:VEVENT')) return [];
  const lines = unfoldIcsLines(rawIcs);
  let method: string | undefined;
  const events: ParsedCalendarEvent[] = [];
  let current: Partial<ParsedCalendarEvent> | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^METHOD:/i.test(trimmed)) {
      method = trimmed.slice(7).trim().toUpperCase();
      continue;
    }
    if (trimmed.toUpperCase() === 'BEGIN:VEVENT') {
      current = {uid: '', summary: '', allDay: false};
      continue;
    }
    if (trimmed.toUpperCase() === 'END:VEVENT') {
      if (current && current.startIso) {
        events.push({
          uid: current.uid || `event-${events.length + 1}`,
          summary: current.summary || 'Termineinladung',
          startIso: current.startIso,
          endIso: current.endIso,
          allDay: Boolean(current.allDay),
          location: current.location,
          description: current.description,
          organizer: current.organizer,
          status: current.status,
          method,
        });
      }
      current = null;
      continue;
    }
    if (!current) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = trimmed.slice(0, colonIdx);
    const keyName = rawKey.split(';')[0].toUpperCase();
    const rawVal = trimmed.slice(colonIdx + 1);

    if (keyName === 'UID') {
      current.uid = rawVal.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 180);
    } else if (keyName === 'SUMMARY') {
      current.summary = unescapeIcsText(rawVal).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 200);
    } else if (keyName === 'LOCATION') {
      current.location = unescapeIcsText(rawVal).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 240);
    } else if (keyName === 'DESCRIPTION') {
      current.description = unescapeIcsText(rawVal).replace(/\0+/g, '').slice(0, 600);
    } else if (keyName === 'STATUS') {
      current.status = rawVal.replace(/[\r\n\0]+/g, '').trim().toUpperCase();
    } else if (keyName === 'ORGANIZER') {
      const cnMatch = /CN=(?:"([^"]+)"|([^;:]+))/i.exec(rawKey);
      const email = rawVal.replace(/^mailto:/i, '').replace(/[\r\n\0]+/g, '').trim();
      const cn = cnMatch ? (cnMatch[1] || cnMatch[2] || '').replace(/[\r\n\0]+/g, ' ').trim() : '';
      current.organizer = cn && email ? `${cn} <${email}>` : cn || email;
    } else if (keyName === 'DTSTART') {
      const parsed = parseIcsDate(rawVal);
      if (parsed) {
        current.startIso = parsed.iso;
        current.allDay = parsed.allDay;
      }
    } else if (keyName === 'DTEND') {
      const parsed = parseIcsDate(rawVal);
      if (parsed) {
        current.endIso = parsed.iso;
      }
    }
  }

  return events.slice(0, 5);
}

/** Formats an event start/end window cleanly in German locale. */
export function formatIcsEventWindow(ev: ParsedCalendarEvent): string {
  const start = new Date(ev.startIso);
  if (Number.isNaN(start.getTime())) return '';
  if (ev.allDay) {
    return `${start.toLocaleDateString('de-DE', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })} (ganztägig)`;
  }
  const datePart = start.toLocaleDateString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const startTime = start.toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
  if (!ev.endIso) return `${datePart}, ${startTime} Uhr`;
  const end = new Date(ev.endIso);
  if (Number.isNaN(end.getTime())) return `${datePart}, ${startTime} Uhr`;
  const endTime = end.toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
  const sameDay = start.toDateString() === end.toDateString();
  if (sameDay) return `${datePart}, ${startTime} – ${endTime} Uhr`;
  return `${datePart}, ${startTime} – ${end.toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
  })}, ${endTime} Uhr`;
}

/** Builds a polite German reply subject & text for RSVP responses. */
export function buildCalendarRsvpReply(
  ev: ParsedCalendarEvent,
  response: 'accept' | 'tentative' | 'decline'
): {subject: string; body: string} {
  const label =
    response === 'accept'
      ? 'Zugesagt'
      : response === 'tentative'
        ? 'Vorläufig'
        : 'Abgesagt';
  const sentence =
    response === 'accept'
      ? `ich nehme die Einladung zu „${ev.summary}“ gerne an.`
      : response === 'tentative'
        ? `ich antworte vorläufig mit „Vielleicht“ auf „${ev.summary}“ und melde mich noch final.`
        : `leider muss ich die Einladung zu „${ev.summary}“ absagen.`;
  const when = formatIcsEventWindow(ev);
  return {
    subject: `${label}: ${ev.summary}`,
    body: `Hallo,\n\n${sentence}${when ? `\nTermin: ${when}` : ''}${
      ev.location ? `\nOrt: ${ev.location}` : ''
    }\n\nViele Grüße`,
  };
}

/** Decodes base64 UTF-8 attachment content safely inside browsers and Node/jsdom. */
export function decodeBase64Utf8(b64: string): string {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  } catch {
    return '';
  }
}
