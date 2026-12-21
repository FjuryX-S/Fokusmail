import {describe, expect, it} from 'vitest';
import {
  DENSITY_OPTIONS,
  PREVIEW_LINE_OPTIONS,
  buildDensitySettingsPatch,
  resolveListDensity,
  resolvePreviewLines,
} from '../mailListView';

describe('mailListView', () => {
  it('exposes all three density options and preview line choices', () => {
    expect(DENSITY_OPTIONS.map((o) => o.id)).toEqual(['compact', 'balanced', 'comfortable']);
    expect(PREVIEW_LINE_OPTIONS.map((o) => o.value)).toEqual([0, 1, 2]);
  });

  it('resolves density with backwards compatibility for compactDensity', () => {
    expect(resolveListDensity({compactDensity: true})).toBe('compact');
    expect(resolveListDensity({compactDensity: false})).toBe('balanced');
    expect(resolveListDensity({compactDensity: false, listDensity: 'comfortable'})).toBe('comfortable');
    expect(resolveListDensity({compactDensity: true, listDensity: 'balanced'})).toBe('balanced');
  });

  it('resolves preview lines from explicit override or density default', () => {
    expect(resolvePreviewLines({compactDensity: true})).toBe(0);
    expect(resolvePreviewLines({compactDensity: false})).toBe(1);
    expect(resolvePreviewLines({compactDensity: false, listDensity: 'comfortable'})).toBe(2);
    expect(resolvePreviewLines({compactDensity: true, previewLines: 2})).toBe(2);
    expect(resolvePreviewLines({compactDensity: false, listDensity: 'comfortable', previewLines: 0})).toBe(0);
    expect(resolvePreviewLines({compactDensity: false, previewLines: 1})).toBe(1);
  });

  it('builds consistent settings patches when switching density', () => {
    expect(buildDensitySettingsPatch('compact')).toEqual({
      listDensity: 'compact',
      compactDensity: true,
      previewLines: 0,
    });
    expect(buildDensitySettingsPatch('balanced')).toEqual({
      listDensity: 'balanced',
      compactDensity: false,
      previewLines: 1,
    });
    expect(buildDensitySettingsPatch('comfortable')).toEqual({
      listDensity: 'comfortable',
      compactDensity: false,
      previewLines: 2,
    });
  });
});
