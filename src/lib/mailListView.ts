/**
 * Darstellungsoptionen für die Nachrichtenliste: Listendichte (`compact`, `balanced`, `comfortable`)
 * und Anzahl der Vorschauzeilen.
 */
import type {AppSettings, MailListDensity, MailPreviewLines} from '../types/mail';

export interface DensityOptionMeta {
  id: MailListDensity;
  label: string;
  shortLabel: string;
  description: string;
  defaultPreviewLines: MailPreviewLines;
}

export const DENSITY_OPTIONS: DensityOptionMeta[] = [
  {
    id: 'compact',
    label: 'Kompakt',
    shortLabel: 'Kompakt',
    description: 'Schlanke Zeilen für maximale Übersicht auf einen Blick.',
    defaultPreviewLines: 0,
  },
  {
    id: 'balanced',
    label: 'Ausgewogen',
    shortLabel: 'Standard',
    description: 'Aufgeräumt und platzsparend mit einer Vorschauzeile.',
    defaultPreviewLines: 1,
  },
  {
    id: 'comfortable',
    label: 'Komfortabel',
    shortLabel: 'Groß',
    description: 'Großzügige Abstände mit bis zu zwei Vorschauzeilen.',
    defaultPreviewLines: 2,
  },
];

export const PREVIEW_LINE_OPTIONS: Array<{value: MailPreviewLines; label: string}> = [
  {value: 0, label: 'Aus'},
  {value: 1, label: '1 Zeile'},
  {value: 2, label: '2 Zeilen'},
];

const VALID_DENSITIES = new Set<MailListDensity>(['compact', 'balanced', 'comfortable']);

/** Resolves the effective mail list density with backwards compatibility for `compactDensity`. */
export function resolveListDensity(
  settings: Pick<AppSettings, 'listDensity' | 'compactDensity'>
): MailListDensity {
  if (settings.listDensity && VALID_DENSITIES.has(settings.listDensity)) {
    return settings.listDensity;
  }
  return settings.compactDensity ? 'compact' : 'balanced';
}

/** Resolves how many preview lines each row should show (0, 1, or 2). */
export function resolvePreviewLines(
  settings: Pick<AppSettings, 'listDensity' | 'compactDensity' | 'previewLines'>
): MailPreviewLines {
  if (settings.previewLines === 0 || settings.previewLines === 1 || settings.previewLines === 2) {
    return settings.previewLines;
  }
  const density = resolveListDensity(settings);
  if (density === 'compact') return 0;
  if (density === 'comfortable') return 2;
  return 1;
}

/** Produces a consistent settings update when the user switches list density mode. */
export function buildDensitySettingsPatch(
  density: MailListDensity
): Pick<AppSettings, 'listDensity' | 'compactDensity' | 'previewLines'> {
  const meta = DENSITY_OPTIONS.find((o) => o.id === density) ?? DENSITY_OPTIONS[1];
  return {
    listDensity: meta.id,
    compactDensity: meta.id === 'compact',
    previewLines: meta.defaultPreviewLines,
  };
}
