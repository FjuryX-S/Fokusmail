/**
 * Hilfsfunktionen für deutschsprachige Datums-/Zeitformate, Datumsgruppen,
 * Avatar-Initialen und deterministische Avatar-Farben.
 */
export function formatMailTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return 'Gestern';
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays < 7) {
    return date.toLocaleDateString('de-DE', {weekday: 'short'});
  }

  return date.toLocaleDateString('de-DE', {day: '2-digit', month: 'short'});
}

export function formatFullDateTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getDateGroupLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;
  const t = date.getTime();

  if (t >= startOfToday) return 'Heute';
  if (t >= startOfYesterday) return 'Gestern';
  if (t >= startOfWeek) return 'Diese Woche';
  return 'Älter';
}

export function getInitials(name: string): string {
  const cleaned = name.replace(/^(Dr\.|Prof\.|Hr\.|Fr\.)\s*/i, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_TONES = [
  'bg-[#dce8f8] text-[#144374] dark:bg-[#1e3a59] dark:text-[#b9d7f8]',
  'bg-[#d9ede2] text-[#194d34] dark:bg-[#1c3d2d] dark:text-[#b4e4cb]',
  'bg-[#f5e4d4] text-[#6d3910] dark:bg-[#442c18] dark:text-[#f2cba9]',
  'bg-[#e6e0f5] text-[#432d79] dark:bg-[#2f254a] dark:text-[#cfc2f3]',
  'bg-[#d7edf0] text-[#114b53] dark:bg-[#193b40] dark:text-[#a8dde4]',
  'bg-[#f3dfe3] text-[#6c2535] dark:bg-[#422029] dark:text-[#f0bac7]',
];

export function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}
