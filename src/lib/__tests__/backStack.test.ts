// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  getBackLayerCount,
  handleSystemBack,
  registerBackLayer,
  resetBackStackForTests,
} from '../backStack';

const tick = () => new Promise<void>((r) => setTimeout(r, 20));
const back = async () => {
  window.history.back();
  await tick();
};

beforeEach(async () => {
  resetBackStackForTests();
  // jsdom keeps history across tests: walk back to the first entry
  while (window.history.length > 1 && (window.history.state as unknown) !== null) {
    window.history.back();
    await tick();
  }
});
afterEach(() => resetBackStackForTests());

describe('backStack', () => {
  it('legt pro offener Ebene einen Verlaufseintrag an', async () => {
    const before = window.history.length;
    const off1 = registerBackLayer(() => {});
    const off2 = registerBackLayer(() => {});
    expect(window.history.length).toBe(before + 2);
    expect(getBackLayerCount()).toBe(2);
    off2();
    off1();
    await tick();
  });

  it('Zurück schließt nur die oberste Ebene', async () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    const offA = registerBackLayer(closeA);
    const offB = registerBackLayer(closeB);
    await back();
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
    offB(); // UI reagiert auf das Schließen
    await tick();
    await back();
    expect(closeA).toHaveBeenCalledTimes(1);
    offA();
    await tick();
  });

  it('räumt den Verlauf auf, wenn eine Ebene per UI geschlossen wird (kein Doppelschließen)', async () => {
    const close = vi.fn();
    const off = registerBackLayer(close);
    const before = window.history.length;
    off();
    await tick();
    expect(close).not.toHaveBeenCalled();
    expect(getBackLayerCount()).toBe(0);
    // ein weiteres Zurück darf nichts mehr schließen
    const other = vi.fn();
    const offOther = registerBackLayer(other);
    offOther();
    await tick();
    expect(other).not.toHaveBeenCalled();
    expect(window.history.length).toBeLessThanOrEqual(before + 1);
  });

  it('öffnet und schließt direkt hintereinander ohne Wettlauf', async () => {
    const closeB = vi.fn();
    const offA = registerBackLayer(() => {});
    offA();
    const offB = registerBackLayer(closeB); // sofort nach dem Schließen (Traversierung läuft noch)
    await tick();
    expect(getBackLayerCount()).toBe(1);
    await back();
    expect(closeB).toHaveBeenCalledTimes(1);
    offB();
    await tick();
  });

  it('mehrere Ebenen gleichzeitig per UI schließen', async () => {
    const offs = [registerBackLayer(() => {}), registerBackLayer(() => {}), registerBackLayer(() => {})];
    offs.reverse().forEach((o) => o());
    await tick();
    expect(getBackLayerCount()).toBe(0);
  });

  it('ohne offene Ebene passiert bei Zurück nichts', async () => {
    const close = vi.fn();
    const off = registerBackLayer(close);
    off();
    await tick();
    await back();
    expect(close).not.toHaveBeenCalled();
  });

  it('nutzt unter nativem Android OnBackPressedDispatcher-Signal statt Browser-Verlauf', () => {
    const setCanGoBack = vi.fn();
    const win = window as Window & {
      Capacitor?: unknown;
      __fokusMailHandleBack?: () => boolean;
    };
    win.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {FokusMailNative: {setCanGoBack}},
    };
    try {
      const historyBefore = window.history.length;
      const closeA = vi.fn();
      const closeB = vi.fn();
      const offA = registerBackLayer(closeA);
      const offB = registerBackLayer(closeB);
      expect(window.history.length).toBe(historyBefore);
      expect(setCanGoBack).toHaveBeenLastCalledWith({canGoBack: true});
      expect(win.__fokusMailHandleBack?.()).toBe(true);
      expect(closeB).toHaveBeenCalledTimes(1);
      expect(closeA).not.toHaveBeenCalled();
      offB();
      expect(handleSystemBack()).toBe(true);
      expect(closeA).toHaveBeenCalledTimes(1);
      offA();
      expect(setCanGoBack).toHaveBeenLastCalledWith({canGoBack: false});
      expect(handleSystemBack()).toBe(false);
    } finally {
      delete win.Capacitor;
    }
  });
});
