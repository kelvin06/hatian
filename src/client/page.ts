/**
 * The browser's back/forward cache can bring a whole page back from memory, still showing whoever
 * was logged in when it was left. Such a page is never used again: it is loaded afresh.
 */

/** An object so tests can stand in for the reload, which jsdom cannot do. */
export const page = { reload: () => window.location.reload() };

export function reloadRestoredPages(): () => void {
  // Hidden while being stored, so nothing old is painted in the moment before the reload.
  const hide = (event: PageTransitionEvent) => {
    if (event.persisted) document.documentElement.style.visibility = 'hidden';
  };
  const reload = (event: PageTransitionEvent) => {
    if (event.persisted) page.reload();
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', reload);
  return () => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', reload);
  };
}
