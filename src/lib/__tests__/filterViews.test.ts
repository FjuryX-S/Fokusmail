import {describe, expect, it} from 'vitest';
import type {SmartViewId} from '../../types/mail';
import {simplifyStoredViews, viewsWithContent} from '../filterViews';

const all: SmartViewId[] = ['relevant', 'priority', 'other', 'orders', 'events', 'newsletter', 'attachments'];

describe('simplifyStoredViews', () => {
  it('removes the retired views once', () => {
    expect(simplifyStoredViews(all, undefined)).toEqual({
      visibleViews: ['relevant', 'other', 'attachments'],
      viewsRevision: 1,
    });
  });
  it('keeps what the user switched on again later', () => {
    expect(simplifyStoredViews(all, 1).visibleViews).toEqual(all);
  });
});

describe('viewsWithContent', () => {
  it('hides empty views but keeps the open one', () => {
    const counts = {attachments: 2, snoozed: 0} as Record<SmartViewId, number>;
    expect(viewsWithContent(['attachments', 'snoozed', 'follow_ups'], counts, 'follow_ups')).toEqual([
      'attachments',
      'follow_ups',
    ]);
  });
});
