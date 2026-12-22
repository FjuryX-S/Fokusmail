/** Which smart views the filter menu offers. */

import type {AppSettings, SmartViewId} from '../types/mail';

/** Topic views that added little next to "Relevant"; still available in the settings. */
export const RETIRED_DEFAULT_VIEWS: SmartViewId[] = ['priority', 'newsletter', 'events', 'orders'];
export const VIEWS_REVISION = 1;

/** One-time cleanup of stored settings; later choices of the user are kept. */
export function simplifyStoredViews(
  visibleViews: SmartViewId[],
  revision: number | undefined
): Pick<AppSettings, 'visibleViews' | 'viewsRevision'> {
  return {
    visibleViews:
      (revision ?? 0) >= VIEWS_REVISION
        ? visibleViews
        : visibleViews.filter((v) => !RETIRED_DEFAULT_VIEWS.includes(v)),
    viewsRevision: VIEWS_REVISION,
  };
}

/** Empty views are hidden, except the one currently open. */
export function viewsWithContent(
  views: SmartViewId[],
  counts: Record<SmartViewId, number>,
  active: SmartViewId
): SmartViewId[] {
  return views.filter((v) => v === active || (counts[v] || 0) > 0);
}
