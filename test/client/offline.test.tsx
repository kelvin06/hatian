/** No signal while the app is open, and figures read again when it comes back into view. */
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FakeApi, field, heading, openApp, reply } from './fake-api';

const bars = () => [...document.querySelectorAll('.offline-bar')];
const said = () => document.getElementById('live')!.textContent;

function signal(on: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on);
  act(() => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
}

/** Lets pending effects run, so the listeners are in place before an event is sent. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

async function back() {
  await settle();
  act(() => void window.dispatchEvent(new Event('focus')));
}

function withExpense() {
  const api = new FakeApi();
  api.me = 2;
  api.addExpense(400_000, [1, 2, 3, 4], { description: 'Transient' });
  return api;
}

describe('no signal while the app is open', () => {
  it.each([
    ['/rides', 'Rides'],
    ['/ride/1', 'Baler overnight'],
    ['/account', 'Account'],
    ['/new', 'New ride'],
  ])('shows one bar at %s, says so once, and clears on reconnect', async (address, title) => {
    openApp(address);
    await heading(title);
    expect(bars()).toHaveLength(0);
    signal(false);
    // The listeners come from an effect, which can lag the first render.
    await waitFor(() => expect(bars().map((bar) => bar.textContent)).toEqual(['Wala kang signal']));
    await waitFor(() => expect(said()).toBe('Wala kang signal.'));
    signal(true);
    await waitFor(() => expect(bars()).toHaveLength(0));
    await waitFor(() => expect(said()).toBe('May signal na ulit.'));
  });

  it('shows on a logged-out screen too', async () => {
    const api = new FakeApi();
    api.me = null;
    openApp('/login', api);
    await heading('Log in');
    signal(false);
    await waitFor(() => expect(bars()).toHaveLength(1));
    signal(true);
  });

  it.each([
    ['/new', 'New ride', 'Ride name'],
    ['/ride/1/settings', 'Ride settings', 'Ride name'],
    ['/ride/1/add', 'Add expense', 'Amount'],
    ['/login', 'Log in', 'Username'],
  ])('keeps what was typed at %s, going offline and back', async (address, title, label) => {
    const api = new FakeApi();
    if (address === '/login') api.me = null;
    const { user } = openApp(address, api);
    await heading(title);
    const input = field(label);
    await user.clear(input);
    await user.type(input, '123');
    signal(false);
    await waitFor(() => expect(bars()).toHaveLength(1));
    expect(field(label)).toBe(input);
    expect(input.value).toBe('123');
    expect(document.activeElement).toBe(input);
    signal(true);
    expect(field(label).value).toBe('123');
  });
});

describe('reopening the app', () => {
  const lead = () => document.querySelector('.figures .lead dd')!.textContent;

  it('reads the figures of a ride again', async () => {
    const api = withExpense();
    openApp('/ride/1', api);
    await heading('Baler overnight');
    expect(lead()).toBe('₱1,000.00');
    api.addExpense(100_000, [2], { description: 'Drinks' });
    await back();
    await waitFor(() => expect(lead()).toBe('₱2,000.00'));
  });

  it('reads the ride list again', async () => {
    const api = withExpense();
    openApp('/rides', api);
    await screen.findByText('Baler overnight');
    api.ride.name = 'Baler, day two';
    await back();
    await screen.findByText('Baler, day two');
  });

  it('keeps the figures when that fails', async () => {
    const api = withExpense();
    openApp('/ride/1', api);
    await heading('Baler overnight');
    api.override = (call) => (call.path === '/rides/1' ? reply({ error: { code: 'server_error' } }, 500) : undefined);
    const before = api.sent('GET', '/rides/1').length;
    await back();
    await waitFor(() => expect(api.sent('GET', '/rides/1').length).toBe(before + 1));
    expect(lead()).toBe('₱1,000.00');
  });

  it.each([
    ['/ride/1/settings', 'Ride settings'],
    ['/ride/1/add', 'Add expense'],
    ['/ride/1/members', 'Members'],
  ])('does not reload the form at %s', async (address, title) => {
    const api = new FakeApi();
    openApp(address, api);
    await heading(title);
    const rides = api.sent('GET', '/rides/1').length;
    const me = api.sent('GET', '/me').length;
    await back();
    await waitFor(() => expect(api.sent('GET', '/me').length).toBe(me + 1));
    await settle();
    expect(api.sent('GET', '/rides/1').length).toBe(rides);
  });
});
