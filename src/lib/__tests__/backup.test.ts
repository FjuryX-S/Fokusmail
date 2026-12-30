import {describe, expect, it, vi} from 'vitest';
import type {MailMessage} from '../../types/mail';
import {getDueOutboxItems, type OutboxItem} from '../outbox';
import {collectBackupHtmlBodies, normalizeBackupHtmlBodies, normalizeBackupOutbox} from '../backup';

describe('backup payload helpers', () => {
  it('collects separately encrypted HTML bodies and inline legacy HTML', async () => {
    const messages = [
      {id: 'm1', hasHtmlBody: true} as MailMessage,
      {id: 'm2', bodyHtml: '<p>inline</p>'} as MailMessage,
      {id: 'm3'} as MailMessage,
    ];
    const loadHtml = vi.fn(async (id: string) => id === 'm1' ? '<p>stored</p>' : null);

    await expect(collectBackupHtmlBodies(messages, loadHtml)).resolves.toEqual([
      {id: 'm1', html: '<p>stored</p>'},
      {id: 'm2', html: '<p>inline</p>'},
    ]);
    expect(loadHtml).toHaveBeenCalledTimes(2);
  });

  it('refuses to create an incomplete backup when an encrypted HTML body is missing', async () => {
    const messages = [{id: 'm1', hasHtmlBody: true} as MailMessage];
    await expect(collectBackupHtmlBodies(messages, async () => null)).rejects.toThrow(/HTML-Nachrichten/);
  });

  it('normalizes optional HTML data and rejects malformed entries', () => {
    expect(normalizeBackupHtmlBodies(undefined)).toEqual([]);
    expect(normalizeBackupHtmlBodies([{id: 'm1', html: '<p>mail</p>'}])).toEqual([
      {id: 'm1', html: '<p>mail</p>'},
    ]);
    expect(() => normalizeBackupHtmlBodies([{id: '', html: 'x'}])).toThrow(/HTML-Eintrag/);
  });

  it('restores in-flight sends as uncertain to prevent duplicate delivery', () => {
    const sending: OutboxItem = {
      id: 'outbox-1',
      accountId: 'acc1',
      fromEmail: 'sender@example.test',
      fromName: 'Sender',
      to: 'recipient@example.test',
      cc: '',
      subject: 'Test',
      body: 'Hello',
      createdAt: '2026-12-28T00:00:00.000Z',
      status: 'sending',
      attempts: 1,
    };
    const queued: OutboxItem = {...sending, id: 'outbox-2', status: 'queued'};
    const restored = normalizeBackupOutbox([sending, queued]);

    expect(restored[0].status).toBe('uncertain');
    expect(restored[0].lastError).toMatch(/Zustellung prüfen/);
    expect(restored[1]).toEqual(queued);
    expect(getDueOutboxItems(restored, Date.parse('2026-12-28T12:00:00.000Z'))).toEqual([queued]);
    expect(normalizeBackupOutbox(undefined)).toEqual([]);
  });

  it('rejects malformed outbox data rather than silently dropping messages', () => {
    expect(() => normalizeBackupOutbox([{id: 'broken'}])).toThrow(/Postausgang/);
  });
});
