/** A small router over the History API: real paths, so invite and reset links survive a refresh. */
import { useSyncExternalStore } from 'react';

/** The two tabs of a ride are one screen: a message shown on one stays on the other. */
export const screenOf = (path: string) => path.replace(/\/+$/, '').replace(/^(\/ride\/\d+)\/shares$/, '$1') || '/';

/**
 * The page this document was opened on, to go back to after logging in. Kept in memory, never read
 * from a parameter, and only a plain in-app path ("//host" and encoded text do not match).
 * A page reached by Back, Forward or a reload does not count: it may be left over from before a log
 * out, and would send the next person to the previous one's screen.
 */
export function openedPage(): string {
  const [entry] = performance.getEntriesByType?.('navigation') ?? [];
  const type = (entry as PerformanceNavigationTiming | undefined)?.type ?? 'navigate';
  const path = window.location.pathname;
  return type === 'navigate' && /^(\/[A-Za-z0-9_-]+)+\/?$/.test(path) ? path : '';
}

const listeners = new Set<() => void>();
/** True from a navigation until a screen heading has taken focus. */
let focusPending = false;
let hasNavigated = false;

const notify = () => listeners.forEach((listener) => listener());

function markNavigation() {
  focusPending = true;
  hasNavigated = true;
}

window.addEventListener('popstate', () => {
  markNavigation();
  notify();
});
// A pasted link that differs only in its #token does not reload the page.
window.addEventListener('hashchange', notify);

export interface NavigateOptions {
  /** Replace the current history entry, so Back does not return to it. */
  replace?: boolean;
  /** Tab switches keep focus where it is. */
  keepFocus?: boolean;
  /** An automatic guard redirect: it must not pull focus on the first page load. */
  redirect?: boolean;
}

export function navigate(to: string, { replace = false, keepFocus = false, redirect = false }: NavigateOptions = {}): void {
  if (replace || redirect) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  if (!keepFocus && !redirect) {
    markNavigation();
    window.scrollTo(0, 0);
  }
  notify();
}

export function takeHeadingFocus(heading: HTMLElement): void {
  const lost = !document.activeElement || document.activeElement === document.body;
  if (focusPending || (hasNavigated && lost)) {
    heading.focus({ preventScroll: true });
    focusPending = false;
  }
}

/** Moves focus to the heading after a change on the same address (save, delete, reopen). */
export function focusHeading(): void {
  // If this heading is about to be replaced, the new one takes over.
  hasNavigated = true;
  document.querySelector<HTMLElement>('main h1')?.focus();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const usePath = () => useSyncExternalStore(subscribe, () => window.location.pathname);

export const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash);
