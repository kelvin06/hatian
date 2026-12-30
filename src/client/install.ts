/** Putting Hatian on the home screen: the service worker and the browser's install offer. */
import { useSyncExternalStore } from 'react';

/** Chrome's install offer. Not in the DOM typings, and no other browser sends it. */
export interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPrompt | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// Listening from the moment the app loads: the browser sends this once, often before anyone has
// opened the Install screen.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  offer = event as InstallPrompt;
  notify();
});
window.addEventListener('appinstalled', () => {
  offer = null;
  justInstalled = true;
  notify();
});

const standalone = () => window.matchMedia?.('(display-mode: standalone)');

/** Already on the home screen: just installed, or opened from there (iOS has its own flag). */
const isInstalled = () =>
  justInstalled || standalone()?.matches === true || (navigator as { standalone?: boolean }).standalone === true;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const media = standalone();
  media?.addEventListener?.('change', listener);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.('change', listener);
  };
};

export const useInstalled = () => useSyncExternalStore(subscribe, isInstalled);

/** True while the browser offers to install and the offer has not been used. */
export const useInstallOffer = () => useSyncExternalStore(subscribe, () => offer !== null);

/** Shows the browser's own dialog. The offer works once, so it is dropped before it is used. */
export async function promptInstall(): Promise<void> {
  const current = offer;
  if (!current) return;
  offer = null;
  notify();
  try {
    await current.prompt();
  } catch {
    // Refused by the browser: the written steps are still on the screen.
  }
}

/** Production only: in development a worker would sit between the page and the dev server. */
export function registerWorker(production = import.meta.env.PROD): void {
  if (!production || !('serviceWorker' in navigator)) return;
  const register = () => {
    // The app works without it; only the offline page is lost.
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
