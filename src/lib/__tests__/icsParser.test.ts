import {describe, expect, it} from 'vitest';
import {
  buildCalendarRsvpReply,
  decodeBase64Utf8,
  formatIcsEventWindow,
  parseIcsEvents,
} from '../icsParser';

describe('icsParser', () => {
  const sampleIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    'UID:evt-123@example.de',
    'SUMMARY:Projekt-Kickoff',
    'DTSTART:20261224T093000Z',
    'DTEND:20261224T103000Z',
    'LOCATION:Raum Berlin\\, 2. OG',
    'ORGANIZER;CN="Anna Schmidt":mailto:anna@example.de',
    'DESCRIPTION:Bitte Unterlagen mitbringen.\\nDanke!',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  it('parses VEVENT metadata cleanly', () => {
    const events = parseIcsEvents(sampleIcs);
    expect(events).toHaveLength(1);
    expect(events[0].uid).toBe('evt-123@example.de');
    expect(events[0].summary).toBe('Projekt-Kickoff');
    expect(events[0].location).toBe('Raum Berlin, 2. OG');
    expect(events[0].organizer).toBe('Anna Schmidt <anna@example.de>');
    expect(events[0].method).toBe('REQUEST');
    expect(formatIcsEventWindow(events[0])).toContain('24.12.2026');
  });

  it('builds German RSVP replies', () => {
    const [ev] = parseIcsEvents(sampleIcs);
    const accept = buildCalendarRsvpReply(ev, 'accept');
    expect(accept.subject).toBe('Zugesagt: Projekt-Kickoff');
    expect(accept.body).toContain('gerne an');

    const decline = buildCalendarRsvpReply(ev, 'decline');
    expect(decline.subject).toBe('Abgesagt: Projekt-Kickoff');
    expect(decline.body).toContain('absagen');
  });

  it('decodes UTF-8 base64 safely', () => {
    const b64 = btoa('BEGIN:VEVENT\r\nSUMMARY:Test\r\nEND:VEVENT');
    expect(decodeBase64Utf8(b64)).toContain('SUMMARY:Test');
  });
});
