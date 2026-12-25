/**
 * Modaler Dialog mit einer kompakten Übersicht aller verfügbaren Tastenkürzel.
 */
import React from 'react';
import {Keyboard, X} from 'lucide-react';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{keys: string[]; label: string}> = [
  {keys: ['/'], label: 'Suche fokussieren'},
  {keys: ['c'], label: 'Neue Nachricht schreiben'},
  {keys: ['j', 'k'], label: 'Nächste / vorherige Mail'},
  {keys: ['r'], label: 'Antworten (mit Zitat & Thread)'},
  {keys: ['a'], label: 'Allen antworten'},
  {keys: ['f'], label: 'Weiterleiten'},
  {keys: ['e'], label: 'Archivieren'},
  {keys: ['#', 'Entf'], label: 'In den Papierkorb verschieben'},
  {keys: ['s'], label: 'Stern / Markierung umschalten'},
  {keys: ['u'], label: 'Gelesen / Ungelesen umschalten'},
  {keys: ['Esc'], label: 'Dialog / Auswahl schließen'},
  {keys: ['?'], label: 'Diese Übersicht anzeigen'},
];

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({open, onClose}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 anim-scale-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] shadow-2xl p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Keyboard className="h-5 w-5 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">Tastaturkürzel</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="divide-y divide-[var(--md-outline)]">
          {SHORTCUTS.map((item) => (
            <div key={item.label} className="flex items-center justify-between gap-3 py-2 text-xs">
              <span className="text-[var(--md-text)]">{item.label}</span>
              <span className="flex items-center gap-1 shrink-0">
                {item.keys.map((k, idx) => (
                  <React.Fragment key={k}>
                    {idx > 0 && <span className="text-[var(--md-text-muted)]">/</span>}
                    <kbd className="rounded-lg bg-[var(--md-surface-subtle)] border border-[var(--md-outline-strong)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--md-text)]">
                      {k}
                    </kbd>
                  </React.Fragment>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
