import {Capacitor} from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register service worker only in web/PWA mode (standalone Android APK bundles assets locally)
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  !Capacitor.isNativePlatform()
) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(<App />);
