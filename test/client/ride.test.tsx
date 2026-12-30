import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { button, FakeApi, field, heading, openApp, refuse, reply } from './fake-api';

const chip = (name: RegExp) => screen.getByRole('checkbox', { name });

describe('add expense', () => {
  it('shows the worked example split while typing, and saves the same shares', async () => {
    const api = new FakeApi();
    api.addExpense(400_000, [1, 2, 3, 4]);
    api.addExpense(150_000, [1, 2, 3, 4]);
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');

    expect(field('Other').checked).toBe(true);
    await user.type(field('Amount'), '1,000');
    await user.click(chip(/Dina Lopez/));
    expect(chip(/Andoy Reyes/).closest('label')!.textContent).toContain('₱333.34');
    expect(chip(/Bea Santos/).closest('label')!.textContent).toContain('₱333.33');
    expect(chip(/Dina Lopez/).closest('label')!.textContent).toContain('Hindi kasama');
    expect(screen.getByText(/May sobrang 1 centavo, mapupunta kay Andoy Reyes \(@Andoy\)\./)).toBeTruthy();

    await user.click(button('Save expense'));
    await heading('Baler overnight');
    expect(screen.getByText('Na-add na ang expense.', { selector: '.notice p' })).toBeTruthy();
    expect(api.sent('POST', '/rides/1/expenses')[0]!.body).toMatchObject({ amountCentavos: 100_000, memberIds: [1, 2, 3], category: 'other' });

    await user.click(screen.getByRole('tab', { name: 'Shares' }));
    expect(location.pathname).toBe('/ride/1/shares');
    const shares = screen.getByRole('table', { name: /Each member's share/ });
    for (const figure of ['₱1,708.34', '₱1,708.33', '₱1,375.00', '₱6,500.00', '₱4,791.66']) {
      expect(within(shares).getAllByText(figure).length).toBeGreaterThan(0);
    }
  });

  it('blocks a bad amount or nobody ticked without sending anything', async () => {
    const { api, user } = openApp('/ride/1/add');
    await heading('Add expense');
    await user.type(field('Amount'), '12.345');
    await user.click(button('Save expense'));
    expect(screen.getByText('Mag-enter ng amount mula ₱0.01 hanggang ₱1,000,000.00.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Amount'));

    await user.clear(field('Amount'));
    await user.type(field('Amount'), '5');
    for (const name of [/Andoy/, /Bea/, /Carlo/, /Dina/]) await user.click(chip(name));
    await user.click(button('Save expense'));
    expect(screen.getByText('Pumili ng kahit isang member.')).toBeTruthy();
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(0);
  });

  it('sends one request for a double click', async () => {
    const api = new FakeApi();
    let release = () => {};
    api.override = (call) =>
      call.method === 'POST' ? new Promise<Response>((done) => (release = () => done(refuse(500, 'server_error')))) : undefined;
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '10');
    await user.dblClick(button('Save expense'));
    expect((button('Saving…') as HTMLButtonElement).disabled).toBe(true);
    await user.type(field('Amount'), '{Enter}');
    release();
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    expect(api.sent('POST', '/rides/1/expenses')).toHaveLength(1);
    expect(field('Amount').value).toBe('10');
    expect(document.activeElement).not.toBe(document.body);
  });

  /** The server saves but the answer is lost. */
  const loseFirstSave = (api: FakeApi) => {
    let lost = false;
    api.override = (call) => {
      if (call.method !== 'POST' || lost) return undefined;
      lost = true;
      const { clientId, amountCentavos, memberIds, category, description } = call.body;
      api.addExpense(amountCentavos, memberIds, { clientId, category, description });
      return Promise.reject(new TypeError('offline'));
    };
  };

  it('retries with the same clientId, so there is one expense', async () => {
    const api = new FakeApi();
    loseFirstSave(api);
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '900');
    await user.click(button('Save expense'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    await user.click(button('Save expense'));
    await heading('Baler overnight');

    const [first, second] = api.sent('POST', '/rides/1/expenses');
    expect(second!.body.clientId).toBe(first!.body.clientId);
    expect(api.expenses).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('updates the saved expense when the values changed before the retry', async () => {
    const api = new FakeApi();
    loseFirstSave(api);
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '900');
    await user.click(button('Save expense'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '950');
    await user.click(chip(/Dina/));
    await user.click(button('Save expense'));
    await heading('Baler overnight');

    expect(api.expenses).toHaveLength(1);
    expect(api.expenses[0]!.amountCentavos).toBe(95_000);
    expect(api.expenses[0]!.shares.map((s) => s.userId)).toEqual([1, 2, 3]);
  });

  it('gives the next new expense a new clientId', async () => {
    const { api, user } = openApp('/ride/1/add');
    for (const amount of ['1', '2']) {
      await heading('Add expense');
      await user.type(field('Amount'), amount);
      await user.click(button('Save expense'));
      await heading('Baler overnight');
      if (amount === '1') await user.click(screen.getByRole('link', { name: 'Add expense' }));
    }
    const [first, second] = api.sent('POST', '/rides/1/expenses');
    expect(second!.body.clientId).not.toBe(first!.body.clientId);
  });
});

describe('edit and delete', () => {
  it('sends only what changed, so shares stay as they are', async () => {
    const api = new FakeApi();
    const expense = api.addExpense(90_000, [2, 3], { category: 'food' });
    const { user } = openApp(`/ride/1/edit/${expense.id}`, api);
    await heading('Edit expense');
    expect(field('Amount').value).toBe('900.00');
    await user.type(field(/Description/), 'Coffee');
    await user.click(button('Save changes'));
    await heading('Baler overnight');
    expect(api.sent('PATCH', `/expenses/${expense.id}`)[0]!.body).toEqual({ description: 'Coffee' });
  });

  it('sends everything after an unanswered edit, so an undone value is not left behind', async () => {
    const api = new FakeApi();
    const expense = api.addExpense(10_000, [1, 2]);
    let lost = false;
    api.override = (call) => {
      if (call.method !== 'PATCH' || lost) return undefined;
      lost = true;
      expense.amountCentavos = call.body.amountCentavos;
      return Promise.reject(new TypeError('offline'));
    };
    const { user } = openApp(`/ride/1/edit/${expense.id}`, api);
    await heading('Edit expense');
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '200');
    await user.click(button('Save changes'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '100');
    await user.click(button('Save changes'));
    await heading('Baler overnight');
    expect(api.expenses[0]!.amountCentavos).toBe(10_000);
  });

  it('asks before deleting and handles an expense that is already gone', async () => {
    const api = new FakeApi();
    api.addExpense(5_000, [1, 2], { description: 'Ice' });
    const { user } = openApp('/ride/1', api);
    await heading('Baler overnight');

    await user.click(button(/Delete\s*Ice/));
    await user.click(button('Cancel'));
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);

    api.expenses = [];
    await user.click(button(/Delete\s*Ice/));
    await user.click(button('Delete expense'));
    await screen.findByText('Na-delete na pala ang expense na iyon.', { selector: '.notice p' });
    expect(screen.getByText('Wala pang expenses')).toBeTruthy();
    expect(document.activeElement!.tagName).toBe('H1');
  });
});

describe('focus', () => {
  it('returns to the control that was used when a confirmed action fails', async () => {
    const api = new FakeApi();
    api.addExpense(5_000, [1, 2], { description: 'Ice' });
    api.override = (call) => (call.method === 'DELETE' ? reply({}, 500) : undefined);
    const { user } = openApp('/ride/1', api);
    await heading('Baler overnight');
    await user.click(button(/Delete\s*Ice/));
    await user.click(button('Delete expense'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    await waitFor(() => expect(document.activeElement).toBe(button(/Delete\s*Ice/)));
  });
});

describe('closed rides and permissions', () => {
  it('lists what was not saved when the ride was closed meanwhile', async () => {
    const { api, user } = openApp('/ride/1/add');
    await heading('Add expense');
    await user.type(field('Amount'), '1000');
    api.ride.status = 'closed';
    await user.click(button('Save expense'));
    await heading('Closed na ang ride na ito.');
    expect(location.pathname).toBe('/closed-while-saving');
    expect(screen.getByText('Other: ₱1,000.00')).toBeTruthy();
    expect(screen.getByText(/I-reopen ang ride, tapos try ulit/)).toBeTruthy();
    expect(screen.queryByText('May naunang version na naka-save')).toBeNull();
  });

  it('says an earlier version is saved when a lost save was edited and the ride then closed', async () => {
    const api = new FakeApi();
    let lost = false;
    api.override = (call) => {
      if (call.method !== 'POST' || lost) return undefined;
      lost = true;
      const { clientId, amountCentavos, memberIds, category, description } = call.body;
      api.addExpense(amountCentavos, memberIds, { clientId, category, description });
      return Promise.reject(new TypeError('offline'));
    };
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '10');
    await user.click(button('Save expense'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    api.ride.status = 'closed';
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '20');
    await user.click(button('Save expense'));
    await heading('Closed na ang ride na ito.');
    expect(screen.getByText('Other: ₱20.00')).toBeTruthy();
    const saved = screen.getByText('May naunang version na naka-save').closest('.notice')!;
    expect(saved.textContent).toContain('Other: ₱10.00');
    expect(saved.textContent).toContain(
      'Shared by Andoy Reyes (@Andoy), Bea Santos (@bea_s), Carlo Dizon (@carlo.d), Dina Lopez (@dina)',
    );
    expect(screen.getByText("Huwag nang i-add ulit. I-reopen ang ride, tapos i-edit ang expense.")).toBeTruthy();
  });

  it('shows what is saved when an unanswered edit meets a closed ride', async () => {
    const api = new FakeApi();
    const expense = api.addExpense(10_000, [1, 2]);
    let lost = false;
    api.override = (call) => {
      if (call.method !== 'PATCH' || lost) return undefined;
      lost = true;
      expense.amountCentavos = call.body.amountCentavos;
      return Promise.reject(new TypeError('offline'));
    };
    const { user } = openApp(`/ride/1/edit/${expense.id}`, api);
    await heading('Edit expense');
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '200');
    await user.click(button('Save changes'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    api.ride.status = 'closed';
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '300');
    await user.click(button('Save changes'));
    await heading('Closed na ang ride na ito.');
    expect(screen.getByText('May naunang version na naka-save').closest('.notice')!.textContent).toContain('Other: ₱200.00');
  });

  it('offers only Reopen on a closed ride, and only to the payer or creator', async () => {
    const api = new FakeApi();
    api.ride.status = 'closed';
    api.addExpense(100, [1]);
    const { user } = openApp('/ride/1', api);
    await heading('Baler overnight');
    expect(screen.queryByRole('link', { name: 'Add expense' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ride settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    await user.click(button('Reopen ride'));
    await screen.findByText('Na-reopen na ang ride.', { selector: '.notice p' });
    expect(screen.getByRole('link', { name: 'Add expense' })).toBeTruthy();
  });

  it('shows a member no management actions, on screen or by address', async () => {
    const api = new FakeApi();
    api.me = 3;
    const other = api.addExpense(100, [1, 3]);
    const { user } = openApp('/ride/1', api);
    await heading('Baler overnight');
    expect(screen.queryByRole('link', { name: 'Ride settings' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen ride' })).toBeNull();
    for (const [path, reason] of [
      ['/ride/1/settings', 'Payer o creator lang ang puwedeng mag-change ng ride na ito.'],
      ['/ride/1/members', 'Payer o creator lang ang puwedeng mag-change ng members.'],
      [`/ride/1/edit/${other.id}`, 'Ang mga in-add mo lang ang puwede mong baguhin. Ang payer, puwedeng baguhin lahat.'],
    ] as const) {
      history.pushState(null, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(await screen.findByText(reason)).toBeTruthy();
      expect(document.querySelector('form')).toBeNull();
    }
    history.pushState(null, '', '/admin');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await heading('Not found');
    await user.click(screen.getByRole('link', { name: 'Pumunta sa rides' }));
    await heading('Rides');
  });

  it('says so and refreshes when the right to save was taken away', async () => {
    const { api, user } = openApp('/ride/1/settings');
    await heading('Ride settings');
    api.override = (call) => {
      if (call.method !== 'PATCH') return undefined;
      api.ride.createdBy = 2;
      api.ride.payerId = 2;
      return refuse(403, 'forbidden', "Hindi mo ito puwedeng gawin.");
    };
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'New name');
    await user.click(button('Save name and date'));
    expect(await screen.findByText("Hindi mo na ito puwedeng gawin, kaya hindi na-save ang change mo.")).toBeTruthy();
    expect(await screen.findByText('Payer o creator lang ang puwedeng mag-change ng ride na ito.')).toBeTruthy();
    expect(screen.queryByText('Na-save na ang ride.')).toBeNull();
  });

  it('says an edit was not saved when the payer changed meanwhile', async () => {
    const api = new FakeApi();
    api.me = 2;
    api.ride.payerId = 2;
    const other = api.addExpense(10_000, [1, 2], { createdBy: 1 });
    const { user } = openApp(`/ride/1/edit/${other.id}`, api);
    await heading('Edit expense');
    api.override = (call) => {
      if (call.method !== 'PATCH') return undefined;
      api.ride.payerId = 1;
      return refuse(403, 'forbidden', "Hindi mo ito puwedeng gawin.");
    };
    await user.clear(field('Amount'));
    await user.type(field('Amount'), '200');
    await user.click(button('Save changes'));
    expect(await screen.findByText("Hindi mo na ito puwedeng gawin, kaya hindi na-save ang change mo.")).toBeTruthy();
    expect(await screen.findByText('Ang mga in-add mo lang ang puwede mong baguhin. Ang payer, puwedeng baguhin lahat.')).toBeTruthy();
  });

  it('says nothing was saved to someone removed while adding', async () => {
    const api = new FakeApi();
    api.me = 3;
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '20');
    api.memberIds = [1, 2, 4];
    api.override = (call) => (call.method === 'POST' ? refuse(404, 'not_found', 'Not found.') : undefined);
    await user.click(button('Save expense'));
    await heading('Not found');
    expect(screen.getByText('Wala na ito, kaya hindi na-save ang change mo.')).toBeTruthy();
    expect(screen.queryByText('Baler overnight')).toBeNull();
  });

  it('shows not found, with no ride data, to someone outside the ride', async () => {
    const api = new FakeApi();
    api.me = 5;
    openApp('/ride/1', api);
    await heading('Not found');
    expect(screen.queryByText('Baler overnight')).toBeNull();
  });
});

describe('members and settings', () => {
  it('applies a change to a freshly read list, keeping someone added meanwhile', async () => {
    const { api, user } = openApp('/ride/1/members');
    await heading('Members');
    api.memberIds.push(5);
    await user.click(button(/Remove\s*Dina Lopez/));
    await user.click(button('Remove member'));
    await screen.findByText('Na-remove si Dina Lopez (@dina).', { selector: '.notice p' });
    expect(api.sent('PUT', '/rides/1/members')[0]!.body.memberIds).toEqual([1, 2, 3, 5]);
    expect(api.memberIds).toEqual([1, 2, 3, 5]);
  });

  it('refuses to remove someone with expenses, on their row', async () => {
    const api = new FakeApi();
    api.addExpense(100, [1, 4]);
    const { user } = openApp('/ride/1/members', api);
    await heading('Members');
    await user.click(button(/Remove\s*Dina Lopez/));
    expect(button(/Remove\s*Dina Lopez/).closest('li')!.textContent).toContain("Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.");
    expect(document.querySelector('dialog')!.open).toBe(false);
  });

  it('sends payerId only when the payer is changed', async () => {
    const { api, user } = openApp('/ride/1/settings');
    await heading('Ride settings');
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'Baler');
    await user.click(button('Save name and date'));
    await screen.findByText('Na-save na ang ride.', { selector: '.notice p' });
    expect(api.sent('PATCH', '/rides/1')[0]!.body).toEqual({ name: 'Baler' });

    await user.click(button('Change payer'));
    expect(screen.getByText('Siya na ang payer.')).toBeTruthy();
    await user.selectOptions(field('Sino ang mag-aabono?'), '2');
    await user.click(button('Change payer'));
    await user.click(within(document.querySelector('dialog')!).getByRole('button', { name: 'Change payer' }));
    await screen.findByText('Si Bea Santos (@bea_s) na ang payer.', { selector: '.notice p' });
    expect(api.sent('PATCH', '/rides/1')[1]!.body).toEqual({ payerId: 2 });
    // Still the creator, so still on settings, but the payer can no longer be changed here.
    expect(screen.getByText('Current payer lang ang puwedeng magpalit ng payer.')).toBeTruthy();
    expect(document.activeElement!.tagName).toBe('H1');
  });

  it('deletes an empty ride after confirming', async () => {
    const { api, user } = openApp('/ride/1/settings');
    await heading('Ride settings');
    api.override = (call) =>
      call.path === '/rides' && api.gone ? reply({ rides: [], myTotalCentavos: 0 }) : undefined;
    await user.click(button('Delete ride'));
    await user.click(within(document.querySelector('dialog')!).getByRole('button', { name: 'Delete ride' }));
    await screen.findByText('Wala ka pang rides');
    expect(api.sent('DELETE', '/rides/1')).toHaveLength(1);
    expect(location.pathname).toBe('/rides');
  });

  it('confirms before closing', async () => {
    const { api, user } = openApp('/ride/1/settings');
    await heading('Ride settings');
    await user.click(button('Close ride'));
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
    await user.click(within(document.querySelector('dialog')!).getByRole('button', { name: 'Close ride' }));
    await screen.findByText('Na-close na ang ride.', { selector: '.notice p' });
    expect(api.ride.status).toBe('closed');
  });
});

describe('text from other people', () => {
  it('is shown as text, never as markup', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const api = new FakeApi();
    api.ride.name = hostile;
    api.addExpense(100, [1], { description: hostile });
    const { user } = openApp('/ride/1', api);
    await heading(hostile);
    expect(document.title).toBe(`${hostile} - Hatian`);
    await user.click(button(/^Delete/));
    expect(screen.getByRole('heading', { level: 2, name: `Delete ${hostile}?` })).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('loading', () => {
  it('shows a load error with a retry, not an empty screen', async () => {
    const api = new FakeApi();
    let fail = true;
    api.override = (call) => (call.path === '/rides' && fail ? reply({}, 500) : undefined);
    const { user } = openApp('/rides', api);
    await screen.findByText("Hindi ma-load ang rides mo. Check your connection, then try ulit.");
    expect(screen.queryByText('Wala ka pang rides')).toBeNull();
    fail = false;
    await user.click(button('Try again'));
    await screen.findByText('Total share mo sa lahat ng rides');
    await waitFor(() => expect(document.activeElement!.tagName).toBe('H1'));
  });
});
