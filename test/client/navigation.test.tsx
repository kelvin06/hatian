/** The bars around a screen, the Account screen, and what each row of the ride list says. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { back, button, FakeApi, heading, openApp, PEOPLE, refuse, reply, tab } from './fake-api';

const bar = () => screen.queryByRole('navigation', { name: 'Main' });
const current = () =>
  [...(bar()?.querySelectorAll('a[aria-current]') ?? [])].map((a) => [a.textContent, a.getAttribute('aria-current')]);
const backTo = () => {
  const link = document.querySelector('header a.back');
  return link && [link.textContent, link.getAttribute('href')];
};
const addExpense = () => screen.queryByRole('link', { name: 'Add expense' });

const summary = (over: object) => ({
  id: 1,
  name: 'Baler overnight',
  date: '2026-12-19',
  status: 'open',
  totalCentavos: 500_000,
  myShareCentavos: 133_333,
  payerId: 2,
  payerName: 'Bea Santos',
  payerUsername: 'bea_s',
  ...over,
});

function listOf(...rides: object[]) {
  const api = new FakeApi();
  api.override = (call) => (call.path === '/rides' ? reply({ rides, myTotalCentavos: 133_333 }) : undefined);
  return api;
}

const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const money = () => [...document.querySelectorAll('.ride-money')].map(words);

describe('a row of the ride list', () => {
  it('gives a rider their share and names the payer', async () => {
    openApp('/rides', listOf(summary({})));
    await heading('Rides');
    await screen.findByText('Baler overnight');
    expect(money()).toEqual(['Share mo ₱1,333.33. Payer: Bea Santos (@bea_s)']);
    const row = words(screen.getByRole('link', { name: /Baler overnight/ }));
    expect(row).toContain('Sat, Dec 19, 2026 Open Ride total ₱5,000.00');
    expect(row.match(/Share mo/g)).toHaveLength(1);
  });

  it('gives the payer the share of the others, and their own share in the small line', async () => {
    openApp('/rides', listOf(summary({ payerId: 1, payerName: 'Andoy Reyes', payerUsername: 'Andoy', status: 'closed' })));
    await screen.findByText('Baler overnight');
    expect(money()).toEqual(['Ikaw ang payer. Share ng iba ₱3,666.67']);
    expect(words(document.querySelector('.meta-line')!)).toBe(
      'Sat, Dec 19, 2026 Closed Ride total ₱5,000.00 Share mo ₱1,333.33',
    );
  });

  it('shows zero to a payer with no expenses, or with only their own', async () => {
    openApp(
      '/rides',
      listOf(
        summary({ payerId: 1, totalCentavos: 0, myShareCentavos: 0 }),
        summary({ id: 2, name: 'Solo', payerId: 1, totalCentavos: 700, myShareCentavos: 700 }),
      ),
    );
    await screen.findByText('Solo');
    expect(money()).toEqual(['Ikaw ang payer. Share ng iba ₱0.00', 'Ikaw ang payer. Share ng iba ₱0.00']);
  });

  it('tells two payers with the same name apart, and never says anyone owes or has paid', async () => {
    openApp(
      '/rides',
      listOf(summary({}), summary({ id: 2, name: 'Silang', payerId: 4, payerUsername: 'dina', status: 'closed' })),
    );
    await screen.findByText('Silang');
    expect(money()).toEqual([
      'Share mo ₱1,333.33. Payer: Bea Santos (@bea_s)',
      'Share mo ₱1,333.33. Payer: Bea Santos (@dina)',
    ]);
    expect(document.querySelector('main')!.textContent).not.toMatch(/owe|pabalik|bayad na|paid/i);
  });

  it('keeps the all-time total and its note above the rows', async () => {
    openApp('/rides', listOf(summary({})));
    await screen.findByText('Baler overnight');
    expect(words(document.querySelector('.total-band')!)).toBe(
      'Total share mo sa lahat ng rides₱1,333.33Hindi ito balance. Hatian does not track bayad.',
    );
    // "New ride" is in the bottom bar now, and only there.
    expect(screen.getAllByRole('link', { name: 'New ride' })).toEqual([tab('New ride')]);
  });
});

describe('the bottom bar', () => {
  it.each([
    ['/rides', 'Rides', 'Rides'],
    ['/new', 'New ride', 'New ride'],
    ['/account', 'Account', 'Account'],
  ])('marks %s as the current page', async (path, title, label) => {
    openApp(path);
    await heading(title);
    expect(current()).toEqual([[label, 'page']]);
  });

  it.each([
    ['/admin', 'Invites and resets', [['Account', 'true']]],
    ['/ride/99', 'Not found', []],
    ['/nowhere', 'Not found', []],
  ])('does not call a tab the current page on %s', async (path, title, marked) => {
    openApp(path);
    await heading(title);
    expect(current()).toEqual(marked);
  });

  it('marks Rides only as the section of a closed ride and of every screen under it', async () => {
    for (const path of ['/ride/1', '/ride/1/shares', '/ride/1/members', '/ride/1/settings', '/ride/1/member/1', '/ride/1/add']) {
      const api = new FakeApi();
      api.ride.status = 'closed';
      openApp(path, api);
      await screen.findByRole('navigation', { name: 'Main' });
      await screen.findByRole('heading', { level: 1, name: /^(?!Loading)/ });
      expect([path, current(), addExpense()]).toEqual([path, [['Rides', 'true']], null]);
      document.body.innerHTML = '';
    }
  });

  it('marks Rides as the section while a ride is loading or did not load', async () => {
    const api = new FakeApi();
    api.override = (call) => (call.path === '/rides/1' ? reply({}, 500) : undefined);
    openApp('/ride/1', api);
    expect(await screen.findByText(/Hindi ma-load ang ride na ito/)).toBeTruthy();
    expect(current()).toEqual([['Rides', 'true']]);
    expect(backTo()).toEqual(['Rides', '/rides']);
  });

  it.each([
    ['/ride/1', 'Baler overnight'],
    ['/ride/1/shares', 'Baler overnight'],
    ['/ride/1/members', 'Members'],
    ['/ride/1/settings', 'Ride settings'],
    ['/ride/1/member/2', 'Bea Santos'],
  ])('gives way to Add expense on %s of an open ride', async (path, title) => {
    openApp(path);
    await heading(title);
    expect(bar()).toBeNull();
    expect(addExpense()!.getAttribute('href')).toBe('/ride/1/add');
  });

  it('gives way to the save button on the add and edit forms', async () => {
    const api = new FakeApi();
    const expense = api.addExpense(100, [1]);
    for (const [path, title, save] of [
      ['/ride/1/add', 'Add expense', 'Save expense'],
      [`/ride/1/edit/${expense.id}`, 'Edit expense', 'Save changes'],
    ] as const) {
      openApp(path, api);
      await heading(title);
      expect([bar(), addExpense()]).toEqual([null, null]);
      expect(button(save).closest('.actionbar')).not.toBeNull();
      document.body.innerHTML = '';
    }
  });

  it('moves between the three tabs, with focus on the new heading', async () => {
    const { user } = openApp('/rides');
    await heading('Rides');
    for (const [label, path] of [
      ['New ride', '/new'],
      ['Account', '/account'],
      ['Rides', '/rides'],
    ] as const) {
      await user.click(tab(label));
      await heading(label);
      expect(location.pathname).toBe(path);
      expect(document.activeElement!.tagName).toBe('H1');
    }
  });
});

describe('Back', () => {
  it.each([
    ['/new', 'New ride', 'Rides', '/rides'],
    ['/admin', 'Invites and resets', 'Account', '/account'],
    ['/nowhere', 'Not found', 'Rides', '/rides'],
    ['/ride/1', 'Baler overnight', 'Rides', '/rides'],
    ['/ride/1/shares', 'Baler overnight', 'Rides', '/rides'],
    ['/ride/1/add', 'Add expense', 'Baler overnight', '/ride/1'],
    ['/ride/1/members', 'Members', 'Baler overnight', '/ride/1'],
    ['/ride/1/settings', 'Ride settings', 'Baler overnight', '/ride/1'],
    ['/ride/1/member/2', 'Bea Santos', 'Baler overnight', '/ride/1/shares'],
  ])('on %s is named after where it goes', async (path, title, label, to) => {
    openApp(path);
    await heading(title);
    expect(backTo()).toEqual([label, to]);
    expect(document.querySelector('header .brand')).toBeNull();
  });

  it.each([
    ['/rides', 'Rides', 'Hatian'],
    ['/account', 'Account', null],
  ])('is not on %s', async (path, title, top) => {
    openApp(path);
    await heading(title);
    expect(backTo()).toBeNull();
    expect(document.querySelector('header')?.textContent ?? null).toBe(top);
  });

  it('goes back to the ride from one of its screens', async () => {
    const { user } = openApp('/ride/1/settings');
    await heading('Ride settings');
    await user.click(back('Baler overnight'));
    await heading('Baler overnight');
  });
});

describe('the account screen', () => {
  it('shows who is logged in, and the admin links to the admin only', async () => {
    const { user } = openApp('/account');
    await heading('Account');
    const main = within(document.querySelector('main')!);
    expect(main.getByText('Andoy Reyes')).toBeTruthy();
    expect(main.getByText('@Andoy')).toBeTruthy();
    expect(button('Log out')).toBeTruthy();
    await user.click(main.getByRole('link', { name: 'Invites and resets' }));
    await heading('Invites and resets');
  });

  it('has no admin links for a member', async () => {
    const api = new FakeApi();
    api.me = PEOPLE[1]!.id;
    openApp('/account', api);
    await heading('Account');
    expect(screen.getByText('Bea Santos')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Invites and resets' })).toBeNull();
    expect(button('Log out')).toBeTruthy();
  });

  it('shows that it is logging out, sends one request, and says so if it failed', async () => {
    const api = new FakeApi();
    let fail = () => {};
    api.override = (call) =>
      call.path === '/logout' ? new Promise<Response>((done) => (fail = () => done(refuse(500, 'server_error')))) : undefined;
    const { user } = openApp('/account', api);
    await heading('Account');
    await user.dblClick(button('Log out'));
    expect((button('Logging out…') as HTMLButtonElement).disabled).toBe(true);
    fail();
    await screen.findByText('Hindi ka pa naka-log out. Check your connection, then try ulit.');
    expect(api.sent('POST', '/logout')).toHaveLength(1);
    expect((button('Log out') as HTMLButtonElement).disabled).toBe(false);

    // The message belongs to that try: leaving the screen drops it.
    await user.click(tab('Rides'));
    await heading('Rides');
    await user.click(tab('Account'));
    await heading('Account');
    expect(screen.queryByText(/Hindi ka pa naka-log out/)).toBeNull();
  });

  it('needs a login', async () => {
    const api = new FakeApi();
    api.me = null;
    openApp('/account', api);
    await heading('Log in');
    expect(location.pathname).toBe('/login');
  });
});
