/**
 * Vollbild-Sperrbildschirm mit PIN-Tastenfeld (PBKDF2-Verifikation) und optionaler
 * nativer Android-Geräte-Entsperrung (Biometrie / PIN / Muster).
 */
import React, {useEffect, useState} from 'react';
import {Delete, Fingerprint, Lock} from 'lucide-react';
import {verifyAppLockPin} from '../lib/appLock';
import {requestNativeDeviceUnlock} from '../lib/imapClient';

interface AppLockOverlayProps {
  salt?: string;
  pinHash?: string;
  isNativeAndroid: boolean;
  onUnlock: () => void;
}

export const AppLockOverlay: React.FC<AppLockOverlayProps> = ({
  salt,
  pinHash,
  isNativeAndroid,
  onUnlock,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCheck = async (candidate: string) => {
    if (candidate.length < 4 || busy || !salt || !pinHash) return;
    setBusy(true);
    setError('');
    try {
      const ok = await verifyAppLockPin(candidate, salt, pinHash);
      if (ok) {
        setPin('');
        onUnlock();
      } else {
        setError('Falsche PIN. Bitte versuche es erneut.');
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleNativeUnlock = async () => {
    if (busy) return; setBusy(true); setError('');
    try { const res=await requestNativeDeviceUnlock('FokusMail entsperren','Mit Fingerabdruck oder Geräte-PIN bestätigen');
      if(res.ok)onUnlock();else setError(res.unsupported?'Keine sichere Gerätesperre eingerichtet.':'Entsperrung abgebrochen.');
    } catch {setError('Geräteauthentifizierung fehlgeschlagen.');} finally {setBusy(false);}
  };
  useEffect(()=>{if(isNativeAndroid)void handleNativeUnlock(); // eslint-disable-next-line react-hooks/exhaustive-deps
  },[isNativeAndroid]);

  const appendDigit = (digit: string) => {
    if (pin.length >= 8 || busy) return;
    setError('');
    setPin((prev) => prev + digit);
  };

  return (
    <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[var(--md-bg)] px-6 py-8">
      <div className="w-full max-w-xs flex flex-col items-center text-center space-y-6">
        <div className="h-14 w-14 rounded-3xl bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shadow-sm">
          <Lock className="h-7 w-7" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-[var(--md-text)]">FokusMail ist gesperrt</h1>
          <p className="mt-1 text-xs text-[var(--md-text-muted)]">
            {isNativeAndroid ? 'Bestätige mit Fingerabdruck oder deiner Android-Geräte-PIN.' : 'Gib deine App-PIN ein, um auf deine Nachrichten zuzugreifen.'}
          </p>
        </div>

        {!isNativeAndroid && <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCheck(pin);
          }}
          className="w-full space-y-4"
        >
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => {
              const cleaned = e.target.value.replace(/\D/g, '').slice(0, 8);
              setPin(cleaned);
              if (error) setError('');
            }}
            placeholder="PIN (4–8 Ziffern)"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] px-4 text-center text-lg font-semibold tracking-[0.35em] text-[var(--md-text)] placeholder:tracking-normal placeholder:font-normal placeholder:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
            autoFocus
          />

          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="min-h-[52px] rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline)] text-lg font-semibold text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] active:scale-95 transition cursor-pointer"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin((prev) => prev.slice(0, -1));
                setError('');
              }}
              aria-label="Ziffer löschen"
              className="min-h-[52px] rounded-2xl bg-[var(--md-surface-subtle)] text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] flex items-center justify-center cursor-pointer"
            >
              <Delete className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="min-h-[52px] rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline)] text-lg font-semibold text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] active:scale-95 transition cursor-pointer"
            >
              0
            </button>
            <button
              type="submit"
              disabled={pin.length < 4 || busy}
              className="min-h-[52px] rounded-2xl bg-[var(--md-primary)] text-sm font-semibold text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] disabled:opacity-45 cursor-pointer"
            >
              OK
            </button>
          </div>
        </form>}

        {isNativeAndroid && (
          <button
            type="button"
            onClick={() => void handleNativeUnlock()}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-surface)] border border-[var(--md-outline-strong)] px-4 text-xs font-semibold text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
          >
            <Fingerprint className="h-4 w-4 text-[var(--md-primary)]" />
            <span>Mit Fingerabdruck / Geräte-PIN entsperren</span>
          </button>
        )}
      </div>
    </div>
  );
};
