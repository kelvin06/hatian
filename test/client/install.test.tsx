/** The Install screen and the links to it. The last block marks the app installed for good. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FakeApi, heading, openApp, tab } from './fake-api';

const loggedOut = () => {
  const api = new FakeApi();
  api.me = null;
  return api;
};
const installButton = () => screen.queryByRole('button', { name: 'Install' });
const bar = () => screen.queryByRole('navigation', { name: 'Main' });

/** Stands in for Chrome's offer to install. */
function offer() {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  const prompt = vi.fn(async () => {});
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
  act(() => void window.dispatchEvent(event));
  return { event, prompt };
}

describe('the Install screen', () => {
  it('is open without a login, with steps for both phones and a way back', async () => {
    const { user } = openApp('/install', loggedOut());
    await heading('Install app');
    // The title, the focus and the event listeners come from effects, which can lag the render.
    await waitFor(() => expect(document.title).toBe('Install app - Hatian'));
    expect(screen.getByRole('heading', { level: 2, name: 'Android (Chrome)' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'iPhone (Safari)' })).toBeTruthy();
    const lists = screen.getAllByRole('list');
    expect(lists.map((list) => within(list).getAllByRole('listitem').length)).toEqual([4, 4]);
    const text = document.querySelector('main')!.textContent!;
    expect(text).toContain('Galing sa Messenger o ibang app?');
    expect(text).toContain('mag-log in ulit sa installed app');
    expect(bar()).toBeNull();
    expect(installButton()).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Balik sa log in' }));
    await heading('Log in');
  });

  it('is linked from the login screen, and takes focus on its heading', async () => {
    const { user } = openApp('/login', loggedOut());
    await user.click(await screen.findByRole('link', { name: 'I-install sa phone' }));
    const h1 = await heading('Install app');
    await waitFor(() => expect(document.activeElement).toBe(h1));
  });

  it('is linked from Account, and keeps the bars of a logged-in person', async () => {
    const { user } = openApp('/account');
    await user.click(await screen.findByRole('link', { name: 'Install app' }));
    const h1 = await heading('Install app');
    await waitFor(() => expect(document.activeElement).toBe(h1));
    expect(tab('Account').getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('header a.back')!.getAttribute('href')).toBe('/account');
    expect(screen.queryByRole('link', { name: 'Balik sa log in' })).toBeNull();
  });

  it('loads directly for a logged-in person with their bars', async () => {
    openApp('/install');
    await heading('Install app');
    expect(bar()).toBeTruthy();
  });

  it('offers Install only once the browser does, and uses the offer once', async () => {
    // Sent before the screen is open, as Chrome does.
    const { user } = openApp('/account');
    await heading('Account');
    const { event, prompt } = offer();
    expect(event.defaultPrevented).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Install app' }));
    await heading('Install app');
    await user.click(installButton()!);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(installButton()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    // Offered again after a "no": the button comes back.
    offer();
    await waitFor(() => expect(installButton()).toBeTruthy());
  });

  it.each([
    ['opened from the home screen', () => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))],
    ['opened from an iPhone home screen', () => Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })],
  ])('says it is installed when %s, and hides the links', async (_, standalone) => {
    standalone();
    openApp('/install', loggedOut());
    await heading('Install app');
    expect(document.querySelector('main')!.textContent).toContain('Naka-install na ang Hatian.');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(installButton()).toBeNull();
    expect(screen.getByRole('link', { name: 'Balik sa log in' })).toBeTruthy();
    delete (navigator as { standalone?: boolean }).standalone;
  });

  it('hides the login and Account links in the installed app', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    openApp('/login', loggedOut());
    await heading('Log in');
    expect(screen.queryByRole('link', { name: 'I-install sa phone' })).toBeNull();
  });

  it('has no Install app row in the installed app', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    openApp('/account');
    await heading('Account');
    expect(screen.queryByRole('link', { name: 'Install app' })).toBeNull();
  });

  it('changes when the app gets installed', async () => {
    openApp('/install');
    await heading('Install app');
    offer();
    act(() => void window.dispatchEvent(new Event('appinstalled')));
    await waitFor(() => expect(document.querySelector('main')!.textContent).toContain('Naka-install na ang Hatian.'));
    expect(installButton()).toBeNull();
  });
});
