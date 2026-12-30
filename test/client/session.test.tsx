import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { page } from '../../src/client/page';
import { openedPage } from '../../src/client/router';
import { back, button, FakeApi, PEOPLE, field, heading, openApp, refuse, reply, tab, userOf } from './fake-api';

async function logInAs(user: UserEvent, name: string) {
  await heading('Log in');
  await user.type(field('Username'), name);
  await user.type(field('Password'), 'sample-pass');
  await user.click(button('Log in'));
}

async function logOut(user: UserEvent) {
  await user.click(tab('Account'));
  await heading('Account');
  await user.click(button('Log out'));
}

async function expireWhileSaving(api: FakeApi, user: UserEvent) {
  await heading('Add expense');
  await user.type(field('Amount'), '123.45');
  await user.type(field(/Description/), 'Fuel');
  api.me = null;
  await user.click(button('Save expense'));
  await heading('Na-log out ka na');
}

describe('log in and out', () => {
  it('sends a logged-out visitor to log in, and explains wrong or locked', async () => {
    const api = new FakeApi();
    api.me = null;
    const { user } = openApp('/ride/1', api);
    await heading('Log in');
    expect(location.pathname).toBe('/login');

    await user.click(button('Log in'));
    expect(screen.getByText('Ilagay ang username mo.')).toBeTruthy();
    expect(screen.getByText('Ilagay ang password mo.')).toBeTruthy();

    await user.type(field('Username'), 'andoy');
    await user.type(field('Password'), 'wrong-pass');
    await user.click(button('Log in'));
    await screen.findByText('Mali ang username o password.');

    api.override = (call) => (call.path === '/login' ? refuse(429, 'locked', 'Masyadong maraming tries. Try ulit after 15 minutes.') : undefined);
    await user.click(button('Log in'));
    await screen.findByText('Masyadong maraming tries. Try ulit after 15 minutes.');
    api.override = () => undefined;
    await user.clear(field('Password'));
    await user.type(field('Password'), 'sample-pass');
    await user.click(button('Log in'));
    // Back to the page asked for.
    await heading('Baler overnight');
  });

  it('leaves nothing private behind after log out', async () => {
    const { user } = openApp('/rides');
    await screen.findByText('Baler overnight');
    await logOut(user);
    await heading('Log in');
    expect(screen.getByText('Naka-log out ka na.', { selector: '.notice p' })).toBeTruthy();
    expect(screen.queryByText('Andoy Reyes')).toBeNull();
    history.pushState(null, '', '/rides');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await heading('Log in');
    expect(screen.queryByText('Baler overnight')).toBeNull();
  });

  it('loads afresh a page the browser brings back from its back/forward cache', async () => {
    const reload = vi.spyOn(page, 'reload').mockImplementation(() => {});
    openApp('/new');
    await heading('New ride');
    const root = document.documentElement;

    // An ordinary load or unload changes nothing.
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(root.style.visibility).toBe('');
    expect(reload).not.toHaveBeenCalled();

    // Stored for Back: nothing may be painted when it returns, and it is not used again.
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(root.style.visibility).toBe('hidden');
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(reload).toHaveBeenCalledTimes(1);

    root.style.visibility = '';
    reload.mockRestore();
  });

  it('does not claim to be logged out when the server did not answer', async () => {
    const api = new FakeApi();
    api.override = (call) => (call.path === '/logout' ? Promise.reject(new TypeError('offline')) : undefined);
    const { user } = openApp('/rides', api);
    await heading('Rides');
    await logOut(user);
    await screen.findByText("Hindi ka pa naka-log out. Check your connection, then try ulit.");
    expect(location.pathname).toBe('/account');
  });
});

describe('a session that ended', () => {
  it('brings the typed expense back to the same person, with the same clientId', async () => {
    const stored = vi.spyOn(Storage.prototype, 'setItem');
    const { api, user } = openApp('/ride/1/add');
    await expireWhileSaving(api, user);
    expect(screen.getByText('Fuel: ₱123.45')).toBeTruthy();
    expect(screen.getByText('Babalik ang na-type mo pagka-log in.')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Log in again' }));
    await logInAs(user, 'Andoy');
    await heading('Add expense');
    expect(field('Amount').value).toBe('123.45');
    expect(field(/Description/).value).toBe('Fuel');
    await user.click(button('Save expense'));
    await heading('Baler overnight');
    const [first, second] = api.sent('POST', '/rides/1/expenses');
    expect(second!.body.clientId).toBe(first!.body.clientId);
    // The draft lives in memory only.
    expect(stored).not.toHaveBeenCalled();
  });

  it('drops the typed expense when someone else logs in', async () => {
    const { api, user } = openApp('/ride/1/add');
    await expireWhileSaving(api, user);
    await user.click(screen.getByRole('link', { name: 'Log in again' }));
    await logInAs(user, 'bea_s');
    await heading('Rides');
    await user.click(screen.getByRole('link', { name: /Baler overnight/ }));
    await user.click(await screen.findByRole('link', { name: 'Add expense' }));
    await heading('Add expense');
    expect(field('Amount').value).toBe('');
  });

  it('is not acted on by a background refresh, so typed input survives until Save', async () => {
    const { api, user } = openApp('/new');
    await heading('New ride');
    await user.type(field('Ride name'), 'Night loop');
    api.me = null;
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(api.sent('GET', '/users')).toHaveLength(2));
    expect(field('Ride name').value).toBe('Night loop');
  });

  it('is noticed while loading too', async () => {
    const { api, user } = openApp('/rides');
    await screen.findByText('Baler overnight');
    api.me = null;
    await user.click(screen.getByRole('link', { name: /Baler overnight/ }));
    await heading('Na-log out ka na');
    expect(screen.queryByText('Hindi pa na-save')).toBeNull();
  });
});

/** The browser says how this document was opened: typed or linked, Back/Forward, or a reload. */
function openedBy(type: NavigationTimingType) {
  return vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as PerformanceNavigationTiming]);
}

function goTo(path: string) {
  history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

const loggedOut = () => {
  const api = new FakeApi();
  api.me = null;
  return api;
};

describe('returning to the page asked for', () => {
  it('goes there after logging in, even after other login screens', async () => {
    const { user } = openApp('/ride/1/shares', loggedOut());
    await heading('Log in');
    await user.click(screen.getByRole('link', { name: 'Password recovery (admin lang)' }));
    await user.click(await screen.findByRole('link', { name: 'Balik sa log in' }));
    await logInAs(user, 'Andoy');
    await heading('Baler overnight');
    expect(location.pathname).toBe('/ride/1/shares');
  });

  it.each([
    ['a ride they are not in', '/ride/1', 'eli'],
    ['the admin screen, for a member', '/admin', 'bea_s'],
  ])('shows Not found for %s', async (_case, path, name) => {
    const { user } = openApp(path, loggedOut());
    await logInAs(user, name);
    await heading('Not found');
    expect(location.pathname).toBe(path);
    expect(screen.queryByText('Baler overnight')).toBeNull();
  });

  it('goes to the rides list after an explicit log out, also when Back was pressed', async () => {
    const { user } = openApp('/ride/1', loggedOut());
    await logInAs(user, 'Andoy');
    await heading('Baler overnight');
    await user.click(back('Rides'));
    await heading('Rides');
    await logOut(user);
    await heading('Log in');
    goTo('/ride/1');
    await heading('Log in');
    await logInAs(user, 'bea_s');
    await heading('Rides');
    expect(location.pathname).toBe('/rides');
  });

  it('is not kept for someone who opened the app logged in', async () => {
    const { user } = openApp('/new');
    await heading('New ride');
    await logOut(user);
    await logInAs(user, 'bea_s');
    await heading('Rides');
  });

  it.each(['back_forward', 'reload'] as const)('does not use a page reached by %s', async (type) => {
    const spy = openedBy(type);
    const { user } = openApp('/new', loggedOut());
    await logInAs(user, 'Andoy');
    await heading('Rides');
    spy.mockRestore();
  });

  it('takes only an in-app path, never an address from the URL', async () => {
    for (const [address, kept] of [
      ['/ride/1/edit/12', '/ride/1/edit/12'],
      [`${location.origin}//evil.example/x`, ''],
      ['/%2F%2Fevil.example', ''],
      ['/', ''],
    ] as const) {
      history.replaceState(null, '', address);
      expect(openedPage()).toBe(kept);
    }

    const { user } = openApp('/login?next=https://evil.example/x', loggedOut());
    await logInAs(user, 'Andoy');
    await heading('Rides');
    expect(location.pathname).toBe('/rides');
  });
});

describe('another tab logging in as someone else', () => {
  it.each([
    ['focus', () => window.dispatchEvent(new Event('focus'))],
    ['visibilitychange', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('switches to that account on %s, says so, and drops what was typed', async (_name, comeBack) => {
    const { api, user } = openApp('/ride/1/add');
    await heading('Add expense');
    await user.type(field('Amount'), '75');
    api.me = 2;
    comeBack();
    await heading('Rides');
    const notice = await screen.findByText('May nag-log in as @bea_s sa ibang tab. Nawala ang hindi pa naka-save dito.', {
      selector: '.notice p',
    });
    // Something was lost, so not the icon of a success.
    const icon = notice.closest('.notice')!.querySelector('svg')!;
    expect(icon.querySelector('circle')).not.toBeNull();
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(0);
    // The account that is now logged in is the one shown.
    await user.click(tab('Account'));
    await heading('Account');
    const shown = document.querySelector('main')!.textContent;
    expect(shown).toContain('Bea Santos');
    expect(shown).not.toContain('Andoy');
  });

  it('does not send a save pressed while the account is still being checked', async () => {
    const { api, user } = openApp('/ride/1/add');
    await heading('Add expense');
    await user.type(field('Amount'), '75');
    let answer = () => {};
    api.override = (call) =>
      call.path === '/me' ? new Promise<Response>((done) => (answer = () => done(reply(userOf(2))))) : undefined;
    window.dispatchEvent(new Event('focus'));
    await user.click(button('Save expense'));
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(0);
    answer();
    await heading('Rides');
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(0);
  });

  it('saves as usual when the check finds the same account', async () => {
    const { api, user } = openApp('/ride/1/add');
    await heading('Add expense');
    await user.type(field('Amount'), '75');
    window.dispatchEvent(new Event('focus'));
    await user.click(button('Save expense'));
    await heading('Baler overnight');
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(1);
  });

  it('closes a question asked under the old account', async () => {
    const api = new FakeApi();
    api.addExpense(5_000, [1, 2], { description: 'Ice' });
    const { user } = openApp('/ride/1', api);
    await heading('Baler overnight');
    await user.click(button(/Delete\s*Ice/));
    api.me = 2;
    window.dispatchEvent(new Event('focus'));
    await heading('Rides');
    expect(document.querySelector('dialog')!.open).toBe(false);
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('while asking who is logged in', () => {
  // A bar that appears or grows around content already on screen makes the page jump.
  it.each([
    ['the admin', 1],
    ['a member', 2],
  ])('paints no header or bar until the answer, then mounts %s\'s page whole', async (_who, id) => {
    const api = new FakeApi();
    let answer = () => {};
    api.override = (call) =>
      call.path === '/me' ? new Promise<Response>((done) => (answer = () => done(reply(userOf(id))))) : undefined;
    openApp('/rides', api);
    expect(document.querySelector('header')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    const boot = document.querySelector('main')!;
    expect(boot.textContent).toContain('Loading');

    answer();
    await screen.findByText('Baler overnight');
    // A different element: the boot screen is removed, not pushed down.
    expect(boot.isConnected).toBe(false);
    expect(document.querySelector('header')!.textContent).toBe('Hatian');
    expect(screen.getByRole('navigation', { name: 'Main' }).textContent).toBe('RidesNew rideAccount');
  });

  it('paints no header for a logged-out visitor on a private address', async () => {
    const api = new FakeApi();
    api.me = null;
    openApp('/rides', api);
    const boot = document.querySelector('main')!;
    expect(document.querySelector('header')).toBeNull();
    await heading('Log in');
    expect(document.querySelector('header')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(boot.isConnected).toBe(false);
  });
});

describe('links from the admin', () => {
  it('registers by invite, keeping the case of the username and the link after a taken name', async () => {
    const api = new FakeApi();
    api.me = null;
    let taken = true;
    api.override = (call) => {
      if (call.path === '/links/check') return reply({ kind: 'invite' });
      if (call.path !== '/register') return undefined;
      if (taken) return refuse(409, 'username_taken', 'Taken na ang username. Pumili ng iba.', { username: 'Taken na ang username. Pumili ng iba.' });
      api.me = 5;
      return reply({ ...userOf(5), username: call.body.username });
    };
    const { user } = openApp('/register#token=abc', api);
    await user.type(await screen.findByLabelText('Username'), 'Eli');
    await user.type(field('Display name'), 'Eli Cruz');
    await user.type(field('Password'), 'long-enough');
    await user.click(button('Create account'));
    await screen.findByText('Taken na ang username. Pumili ng iba.');
    expect(location.hash).toBe('#token=abc');
    expect(document.activeElement).toBe(field('Username'));

    taken = false;
    await user.click(button('Create account'));
    await heading('Rides');
    expect(api.sent('POST', '/register')[1]!.body).toEqual({ token: 'abc', username: 'Eli', displayName: 'Eli Cruz', password: 'long-enough' });
    expect(screen.getByText('Ready na ang account mo. Naka-log in ka as @Eli.', { selector: '.notice p' })).toBeTruthy();
  });

  it.each([
    ['no token', '/register', reply({ kind: 'invite' })],
    ['a used link', '/register#token=x', refuse(410, 'link_invalid')],
    ['a link of the other kind', '/reset#token=x', reply({ kind: 'invite' })],
  ])('says %s is no longer valid', async (_case, address, answer) => {
    const api = new FakeApi();
    api.override = (call) => (call.path === '/links/check' ? answer : undefined);
    openApp(address, api);
    await screen.findByText('Hindi na valid ang link na ito. Humingi ng bago sa admin.');
    expect(document.querySelector('form')).toBeNull();
  });

  it('resets a password, ends the session on this device and fills in the username', async () => {
    const api = new FakeApi();
    api.override = (call) => {
      if (call.path === '/links/check') return reply({ kind: 'reset', username: 'bea_s' });
      if (call.path === '/reset') return reply(null, 204);
      return undefined;
    };
    const { user } = openApp('/reset#token=abc', api);
    await screen.findByText('For @bea_s');
    await user.type(field('New password'), 'another-pass');
    await user.click(button('Save new password'));
    await heading('Log in');
    expect(api.sent('POST', '/logout')).toHaveLength(1);
    expect(field('Username').value).toBe('bea_s');
    expect(screen.getByText('Napalitan na ang password. Mag-log in as @bea_s.', { selector: '.notice p' })).toBeTruthy();
  });

  it('creates invite and reset links for the admin, and drops them on leaving', async () => {
    const api = new FakeApi();
    api.override = (call) =>
      call.path === '/admin/invites'
        ? reply({ url: `http://localhost/${call.body.kind}#token=secret`, expiresAt: '2027-01-06T04:00:00.000Z' })
        : undefined;
    const { user } = openApp('/admin', api);
    await heading('Invites and resets');
    await user.click(button('Create invite link'));
    expect((await screen.findByLabelText('Invite link')).getAttribute('value')).toContain('/invite#token=');
    expect(document.activeElement).toBe(field('Invite link'));
    await user.click(button('Create reset link'));
    expect(screen.getByText('Piliin kung kanino ang reset link.')).toBeTruthy();
    // Someone who registered while the screen was open appears without a reload.
    api.override = ((before) => (call) =>
      call.path === '/users' ? reply([...PEOPLE, { id: 9, username: 'new_one', displayName: 'New One' }]) : before(call))(api.override);
    field('Member').blur();
    field('Member').focus();
    await screen.findByRole('option', { name: 'New One (@new_one)' });
    await user.selectOptions(field('Member'), '2');
    await user.click(button('Create reset link'));
    await screen.findByLabelText('Reset link for Bea Santos (@bea_s)');
    await user.click(back('Account'));
    await heading('Account');
    await user.click(screen.getByRole('link', { name: 'Invites and resets' }));
    await heading('Invites and resets');
    expect(screen.queryByLabelText('Invite link')).toBeNull();
  });

  it('gives the admin a recovery link only for the right setup key', async () => {
    const api = new FakeApi();
    api.me = null;
    api.override = (call) => {
      if (call.path !== '/admin/recover') return undefined;
      return call.body.setupToken === 'right'
        ? reply({ url: 'http://localhost/reset#token=r', expiresAt: '2027-01-06T04:00:00.000Z' })
        : refuse(403, 'bad_token', 'Mali ang setup key.');
    };
    const { user } = openApp('/recover', api);
    await user.type(await screen.findByLabelText('Setup key'), 'wrong');
    await user.click(button('Get reset link'));
    await screen.findByText('Mali ang setup key.');
    await user.clear(field('Setup key'));
    await user.type(field('Setup key'), 'right');
    await user.click(button('Get reset link'));
    await screen.findByLabelText('Reset link for the admin account');
  });
});
