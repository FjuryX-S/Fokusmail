import {describe, expect, it} from 'vitest';
import {createOutboxItem, getDueOutboxItems, isTransientSendError, recoverInterruptedOutboxItems} from '../outbox';

describe('outbox', () => {
  it('distinguishes queued vs future scheduled items', () => {
    const now = Date.now();
    const queued = createOutboxItem({
      accountId: 'a1',
      fromEmail: 'ich@posteo.de',
      fromName: 'Ich',
      to: 'bob@example.de',
      cc: '',
      subject: 'Sofort',
      body: 'Hallo',
    });
    const future = createOutboxItem(
      {
        accountId: 'a1',
        fromEmail: 'ich@posteo.de',
        fromName: 'Ich',
        to: 'bob@example.de',
        cc: '',
        subject: 'Später',
        body: 'Hallo',
      },
      {scheduledFor: new Date(now + 60 * 60_000).toISOString()}
    );

    expect(queued.status).toBe('queued');
    expect(future.status).toBe('scheduled');
    expect(getDueOutboxItems([queued, future], now).map((i) => i.subject)).toEqual(['Sofort']);
    expect(getDueOutboxItems([queued, future], now + 2 * 60 * 60_000)).toHaveLength(2);
  });

  it('never automatically retries items with an uncertain delivery outcome', () => {
    const uncertain = {...createOutboxItem({accountId:'a1', fromEmail:'a@b.de', fromName:'A', to:'b@c.de', cc:'', subject:'Unklar', body:'Hallo'}), status:'uncertain' as const};
    expect(getDueOutboxItems([uncertain])).toEqual([]);
  });

  it('classifies transient offline errors vs auth failures', () => {
    expect(isTransientSendError('offline_no_server')).toBe(true);
    expect(isTransientSendError('error', 'Netzwerk-Zeitüberschreitung')).toBe(true);
    expect(isTransientSendError('auth_failed', 'Falsches Passwort')).toBe(false);
    expect(isTransientSendError('delivery_unknown', 'Zustellung unklar')).toBe(false);
  });
  it('recovers persisted in-flight sends as uncertain after restart', () => {
    const sending = {...createOutboxItem({accountId:'a1', fromEmail:'a@b.de', fromName:'A', to:'b@c.de', cc:'', subject:'Unterbrochen', body:'Hallo'}), status:'sending' as const};
    const queued = createOutboxItem({accountId:'a1', fromEmail:'a@b.de', fromName:'A', to:'c@d.de', cc:'', subject:'Wartend', body:'Hallo'});
    const recovered = recoverInterruptedOutboxItems([sending, queued]);

    expect(recovered[0]).toMatchObject({status:'uncertain', lastError:'DELIVERY_UNKNOWN'});
    expect(recovered[1]).toEqual(queued);
    expect(getDueOutboxItems(recovered)).toEqual([queued]);
    expect(sending.status).toBe('sending');
  });

});
