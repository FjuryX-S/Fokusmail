// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ComposeModal, type ComposeDraft} from '../../components/ComposeModal';
import type {MailAccount} from '../../types/mail';

const account = {id: 'acc1', displayName: 'Test', email: 'me@example.org', signature: ''} as MailAccount;

describe('compose recovery', () => {
  it('keeps entered fields on account refresh and restores the encrypted snapshot on remount', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const initial: ComposeDraft = {
      accountId: account.id, to: 'to@example.org', cc: 'cc@example.org',
      bcc: 'bcc@example.org', subject: 'Betreff', body: 'Ursprünglich',
    };
    const changed = vi.fn<(draft: ComposeDraft) => void>();
    const render = (accounts: MailAccount[], draft: ComposeDraft, open = true) => (
      <ComposeModal open={open} accounts={accounts} initialDraft={draft}
        onDraftChange={changed} onClose={() => {}} onSend={() => {}} onSaveDraft={() => {}} />
    );
    try {
      await act(async () => {root.render(render([account], initial));});
      const textarea = host.querySelector('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Weitergeschrieben');
        textarea.dispatchEvent(new Event('input', {bubbles: true}));
      });
      expect(changed.mock.lastCall?.[0].body).toBe('Weitergeschrieben');
      await act(async () => {root.render(render([{...account}], initial));});
      expect(host.querySelector('textarea')?.value).toBe('Weitergeschrieben');
      expect(host.querySelector<HTMLInputElement>('#compose-cc')?.value).toBe(initial.cc);
      expect(host.querySelector<HTMLInputElement>('#compose-bcc')?.value).toBe(initial.bcc);
      const snapshot = changed.mock.lastCall![0];
      await act(async () => {root.render(render([account], initial, false));});
      await act(async () => {root.render(render([account], snapshot));});
      expect(host.querySelector('textarea')?.value).toBe('Weitergeschrieben');
      expect(host.querySelector<HTMLInputElement>('#compose-subject')?.value).toBe(initial.subject);
      expect(host.querySelector<HTMLInputElement>('#compose-bcc')?.value).toBe(initial.bcc);
    } finally {
      await act(async () => {root.unmount();});
      host.remove();
    }
  });
});
