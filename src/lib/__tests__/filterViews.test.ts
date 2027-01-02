import {describe, expect, it} from 'vitest';
import type {SmartViewId} from '../../types/mail';
import {simplifyStoredViews, viewsWithContent} from '../filterViews';

const all: SmartViewId[] = ['relevant', 'priority', 'other', 'orders', 'events', 'newsletter', 'attachments'];

describe('simplifyStoredViews', () => {
  it('removes the retired views once', () => {
    expect(simplifyStoredViews(all, undefined)).toEqual({
      visibleViews: ['relevant', 'other', 'attachments'],
      viewsRevision: 2,
    });
  });
  it('keeps other user-selected views, but never restores the obsolete invoice view', () => {
    for (const revision of [1, 2]) {
      expect(simplifyStoredViews(all, revision).visibleViews).toEqual(all.filter((v) => v !== 'orders'));
    }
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
