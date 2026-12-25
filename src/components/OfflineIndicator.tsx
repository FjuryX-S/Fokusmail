/**
 * Dezenter Hinweisbalken, sobald keine aktive Internetverbindung besteht.
 */
import React from 'react';
import {WifiOff} from 'lucide-react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-5 left-4 z-50 flex items-center gap-2 rounded-full bg-[var(--md-surface-container-high)] border border-[var(--md-outline-strong)] px-4 py-2 text-xs font-medium text-[var(--md-text)] shadow-md anim-fade-up"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
      <span>Offline-Modus · Gespeicherte Mails verfügbar</span>
    </div>
  );
};
