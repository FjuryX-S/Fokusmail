/**
 * React-Hook zur Integration überlagernder UI-Ebenen in den zentralen Zurück-Stapel (`backStack.ts`).
 */
import {useEffect, useRef} from 'react';
import {registerBackLayer} from '../lib/backStack';

/**
 * While `open` is true, the system back gesture / back button closes this layer
 * (via `onClose`) instead of leaving the app. Layers opened later close first.
 */
export function useBackLayer(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    return registerBackLayer(() => closeRef.current());
  }, [open]);
}
