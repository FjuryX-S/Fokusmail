/**
 * Central "Back" handling for the whole app (Android back gesture / back button, browser back).
 *
 * Every UI layer that sits "one level deeper" than the screen below it (an opened mail, a dialog,
 * the side drawer, a non-home folder, ...) registers itself while it is open. For each open layer one
 * browser-history entry is pushed. Capacitor's Android activity forwards the system back gesture to
 * the WebView history and only exits the app once the history is empty. Pressing back therefore
 * closes the topmost layer instead of closing the app; with no layer open, back exits as usual.
 */

interface Layer {
  close: () => void;
}

const STATE_KEY = 'fmBackDepth';

interface CapacitorLike {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    FokusMailNative?: {
      setCanGoBack?: (opts: {canGoBack: boolean}) => Promise<void> | void;
    };
  };
}

interface BackWindow extends Window {
  Capacitor?: CapacitorLike;
  __fokusMailHandleBack?: () => boolean;
}

const layers: Layer[] = [];
/** Number of history entries pushed by this module and not yet popped. */
let pushed = 0;
/** Programmatic history.go() calls whose popstate event has not arrived yet. */
let pendingProgrammaticPops = 0;
let syncRequested = false;
let listening = false;
let lastNativeCanGoBack: boolean | null = null;

function getBackWindow(): BackWindow | null {
  return typeof window !== 'undefined' ? (window as BackWindow) : null;
}

function isNativeAndroidPlatform(): boolean {
  const cap = getBackWindow()?.Capacitor;
  if (!cap?.isNativePlatform?.()) return false;
  const platform = cap.getPlatform?.();
  return !platform || platform === 'android';
}

function canUseHistory(): boolean {
  return typeof window !== 'undefined' && typeof window.history !== 'undefined';
}

function notifyNativeBackState(): void {
  if (!isNativeAndroidPlatform()) return;
  const canGoBack = layers.length > 0;
  if (lastNativeCanGoBack === canGoBack) return;
  lastNativeCanGoBack = canGoBack;
  try {
    void getBackWindow()?.Capacitor?.Plugins?.FokusMailNative?.setCanGoBack?.({canGoBack});
  } catch {
    // Ignore when native bridge is not ready yet.
  }
}

/**
 * Handles a system back press/gesture (invoked directly by Android's OnBackPressedDispatcher).
 * Returns true if an open app layer was closed, or false if the app is at the root screen.
 */
export function handleSystemBack(): boolean {
  const top = layers[layers.length - 1];
  if (!top) {
    return false;
  }
  top.close();
  return true;
}

function attachGlobalHandler(): void {
  const win = getBackWindow();
  if (win) {
    win.__fokusMailHandleBack = handleSystemBack;
  }
}

function sync(): void {
  attachGlobalHandler();
  if (isNativeAndroidPlatform()) {
    // Native Android drives back directly via OnBackPressedDispatcher -> handleSystemBack().
    notifyNativeBackState();
    return;
  }
  if (!canUseHistory()) return;
  if (pendingProgrammaticPops > 0) {
    // A history traversal is still in flight; running another one now would race with it.
    syncRequested = true;
    return;
  }
  if (layers.length > pushed) {
    while (pushed < layers.length) {
      pushed += 1;
      window.history.pushState({[STATE_KEY]: pushed}, '');
    }
  } else if (layers.length < pushed) {
    const steps = pushed - layers.length;
    pushed = layers.length;
    pendingProgrammaticPops += 1;
    window.history.go(-steps);
  }
}

function onPopState(event: PopStateEvent): void {
  if (pendingProgrammaticPops > 0) {
    pendingProgrammaticPops -= 1;
    if (pendingProgrammaticPops === 0 && syncRequested) {
      syncRequested = false;
      sync();
    }
    return;
  }

  const raw = (event.state as Record<string, unknown> | null)?.[STATE_KEY];
  const target = typeof raw === 'number' ? raw : 0;

  if (target > pushed) {
    // Browser "forward": the layer behind it no longer exists, so step back again.
    pushed = target;
    sync();
    return;
  }

  // Real back navigation: close the topmost open layer.
  pushed = Math.max(0, target);
  handleSystemBack();
}

function ensureListening(): void {
  attachGlobalHandler();
  if (isNativeAndroidPlatform()) return;
  if (listening || !canUseHistory()) return;
  window.addEventListener('popstate', onPopState);
  listening = true;
}

/** Registers an open layer. Returns a function that unregisters it. */
export function registerBackLayer(close: () => void): () => void {
  ensureListening();
  const layer: Layer = {close};
  layers.push(layer);
  sync();
  return () => {
    const idx = layers.indexOf(layer);
    if (idx >= 0) layers.splice(idx, 1);
    sync();
  };
}

/** Number of currently registered layers (mainly for tests/diagnostics). */
export function getBackLayerCount(): number {
  return layers.length;
}

/** Test helper: forget all layers and listeners. */
export function resetBackStackForTests(): void {
  layers.length = 0;
  pushed = 0;
  pendingProgrammaticPops = 0;
  syncRequested = false;
  lastNativeCanGoBack = null;
  if (listening && canUseHistory()) {
    window.removeEventListener('popstate', onPopState);
  }
  const win = getBackWindow();
  if (win?.__fokusMailHandleBack === handleSystemBack) {
    delete win.__fokusMailHandleBack;
  }
  listening = false;
}
