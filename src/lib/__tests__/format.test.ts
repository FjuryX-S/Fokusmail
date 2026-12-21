import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {formatFullDateTime, formatMailTime, getAvatarTone, getDateGroupLabel, getInitials} from '../format';

// Feste "Jetzt"-Zeit: Mittwoch, 17.06.2026, 12:00 lokale Zeit
const NOW = new Date(2026, 5, 17, 12, 0, 0);
const daysAgo = (n: number, hour = 12) => new Date(2026, 5, 17 - n, hour, 0, 0).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('formatMailTime', () => {
  it('zeigt heute die Uhrzeit', () => {
    expect(formatMailTime(daysAgo(0, 9))).toMatch(/^09:00$/);
  });

  it('zeigt gestern als "Gestern"', () => {
    expect(formatMailTime(daysAgo(1))).toBe('Gestern');
  });

  it.each([2, 3, 6])('zeigt vor %i Tagen den Wochentag', (n) => {
    const out = formatMailTime(daysAgo(n));
    expect(out).toMatch(/^(Mo|Di|Mi|Do|Fr|Sa|So)\.?$/);
  });

  it.each([7, 30, 200])('zeigt vor %i Tagen Tag und Monat', (n) => {
    expect(formatMailTime(daysAgo(n))).toMatch(/^\d{2}\. /);
  });
});

describe('formatFullDateTime', () => {
  it('enthält Jahr, Monat und Uhrzeit', () => {
    const out = formatFullDateTime(new Date(2026, 0, 5, 8, 30).toISOString());
    expect(out).toContain('2026');
    expect(out).toContain('Januar');
    expect(out).toContain('08:30');
  });
});

describe('getDateGroupLabel', () => {
  it.each([
    [daysAgo(0, 0), 'Heute'],
    [daysAgo(1), 'Gestern'],
    [daysAgo(2), 'Diese Woche'],
    [daysAgo(6), 'Diese Woche'],
    [daysAgo(7), 'Älter'],
    [daysAgo(365), 'Älter'],
  ])('%s -> %s', (iso, label) => {
    expect(getDateGroupLabel(iso)).toBe(label);
  });
});

describe('getInitials', () => {
  it.each([
    ['Max Mustermann', 'MM'],
    ['max mustermann', 'MM'],
    ['Anna Maria Schmidt', 'AS'],
    ['Cher', 'CH'],
    ['X', 'X'],
    ['Dr. Eva Klein', 'EK'],
    ['Prof. Otto', 'OT'],
    ['  Lisa   Müller  ', 'LM'],
    ['', '?'],
    ['   ', '?'],
  ])('%j -> %s', (name, expected) => {
    expect(getInitials(name)).toBe(expected);
  });
});

describe('getAvatarTone', () => {
  it('ist deterministisch', () => {
    expect(getAvatarTone('max@example.com')).toBe(getAvatarTone('max@example.com'));
  });

  it('liefert für beliebige Seeds eine gültige Klasse', () => {
    for (const seed of ['', 'a', 'Zoë', 'x'.repeat(5000), '😀']) {
      expect(getAvatarTone(seed)).toMatch(/^bg-\[#/);
    }
  });

  it('verteilt unterschiedliche Seeds auf mehrere Farbtöne', () => {
    const tones = new Set(Array.from({length: 50}, (_, i) => getAvatarTone(`seed-${i}`)));
    expect(tones.size).toBeGreaterThan(1);
  });
});
