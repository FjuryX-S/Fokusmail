/**
 * Empfänger-Eingabefeld mit lokaler Autovervollständigung aus bisherigen Nachrichten und Konten.
 */
import React, {useMemo, useState} from 'react';
import {
  applyContactSuggestion,
  ContactSuggestion,
  filterContactSuggestions,
} from '../lib/mailCompose';

interface ContactAutocompleteInputProps {
  id: string;
  value: string;
  contacts: ContactSuggestion[];
  placeholder?: string;
  autoFocus?: boolean;
  onChange: (nextValue: string) => void;
}

/**
 * Text input for recipient fields (An/Cc/Bcc) with live keyboard- & mouse-friendly
 * contact autocomplete drawn from previously seen/sent messages.
 */
export const ContactAutocompleteInput: React.FC<ContactAutocompleteInputProps> = ({
  id,
  value,
  contacts,
  placeholder,
  autoFocus,
  onChange,
}) => {
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = useMemo(
    () => (focused && contacts.length > 0 ? filterContactSuggestions(contacts, value, 6) : []),
    [focused, contacts, value]
  );

  const open = suggestions.length > 0;
  const clampedIndex = open ? Math.min(activeIndex, suggestions.length - 1) : 0;

  const commitSuggestion = (email: string) => {
    onChange(applyContactSuggestion(value, email));
    setActiveIndex(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && suggestions[clampedIndex]) {
      e.preventDefault();
      commitSuggestion(suggestions[clampedIndex].email);
    } else if (e.key === 'Escape') {
      setFocused(false);
    }
  };

  return (
    <div className="relative flex-1 min-w-0">
      <input
        id={id}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        value={value}
        autoFocus={autoFocus}
        onFocus={() => {
          setFocused(true);
          setActiveIndex(0);
        }}
        onBlur={() => {
          // Small delay lets mouse/touch selection fire before hiding the dropdown
          window.setTimeout(() => setFocused(false), 120);
        }}
        onKeyDown={handleKeyDown}
        onChange={(e) => {
          onChange(e.target.value);
          setFocused(true);
          setActiveIndex(0);
        }}
        placeholder={placeholder}
        aria-autocomplete="list"
        aria-expanded={open}
        className="w-full bg-transparent text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
      />
      {open && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-full z-40 mt-2 max-h-56 overflow-y-auto rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-1"
        >
          {suggestions.map((c, idx) => {
            const active = idx === clampedIndex;
            return (
              <li
                key={c.email}
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitSuggestion(c.email);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`flex flex-col px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                    : 'text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                }`}
              >
                <span className="text-xs font-semibold truncate">{c.name}</span>
                <span
                  className={`text-[11px] truncate ${
                    active ? 'opacity-85' : 'text-[var(--md-text-muted)]'
                  }`}
                >
                  {c.email}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
