import { fireEvent, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { button, type Call, FakeApi, field, heading, openApp, PEOPLE, refuse } from './fake-api';

/** The server saves the ride but the first answer is lost. */
function loseFirstCreate(api: FakeApi) {
  let lost = false;
  api.override = (call) => {
    if (call.method !== 'POST' || call.path !== '/rides' || lost) return undefined;
    lost = true;
    const { clientId, name, date, payerId, memberIds } = call.body;
    api.rideKey = clientId;
    api.ride = { id: 2, name, date, status: 'open', createdBy: 1, payerId };
    api.memberIds = [...new Set<number>([1, payerId, ...memberIds])];
    return Promise.reject(new TypeError('offline'));
  };
}

const writes = (api: FakeApi): Call[] => api.calls.filter((call) => ['PATCH', 'PUT'].includes(call.method));
const tick = (user: UserEvent, name: RegExp) => user.click(screen.getByRole('checkbox', { name }));

/** Fills the form, loses the first answer, and leaves the form ready to be sent again. */
async function failFirstSave({ payer = '1', others = [/Bea Santos/] } = {}) {
  const api = new FakeApi();
  loseFirstCreate(api);
  const { user } = openApp('/new', api);
  await heading('New ride');
  await user.type(field('Ride name'), 'Night loop');
  fireEvent.change(field('Date'), { target: { value: '2026-12-20' } });
  await user.selectOptions(field('Payer'), payer);
  for (const name of others) await tick(user, name);
  await user.click(button('Create ride'));
  await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
  return { api, user };
}

const notice = () => document.querySelector('.notice p')!.textContent;

/** What the payer (Bea) does to the saved ride before the creator retries. */
function payerChanges(api: FakeApi, add: number[] = [3]) {
  api.ride.name = 'Night loop (Bea)';
  api.memberIds = [...api.memberIds, ...add];
}

const retype = async (user: UserEvent, value: string) => {
  await user.clear(field('Ride name'));
  await user.type(field('Ride name'), value);
};

/** Enough accounts to reach the 50-member limit; ids from 6 up. */
async function withBigGroup(run: () => Promise<void>) {
  const extra = Array.from({ length: 50 }, (_, i) => ({ id: i + 6, username: `rider${i + 6}`, displayName: `Rider ${i + 6}` }));
  PEOPLE.push(...extra);
  try {
    await run();
  } finally {
    PEOPLE.splice(PEOPLE.length - extra.length);
  }
}

const tickIds = (ids: number[]) => {
  for (const id of ids) fireEvent.click(document.querySelector(`input[name="m"][value="${id}"]`)!);
};
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('creating a ride', () => {
  it('sends a clientId, and a new one for the next ride', async () => {
    const { api, user } = openApp('/new');
    for (const name of ['One', 'Two']) {
      await heading('New ride');
      await user.type(field('Ride name'), name);
      fireEvent.change(field('Date'), { target: { value: '2026-12-20' } });
      await user.click(button('Create ride'));
      await heading(name);
      expect(notice()).toBe('Na-create na ang ride.');
      await user.click(screen.getByRole('link', { name: 'Rides' }));
      await heading('Rides');
      if (name === 'One') await user.click(screen.getByRole('link', { name: 'New ride' }));
    }
    const [first, second] = api.sent('POST', '/rides');
    expect(first!.body.clientId).toMatch(/^[0-9a-f]{32}$/);
    expect(second!.body.clientId).not.toBe(first!.body.clientId);
    // A first answer needs no follow-up.
    expect(writes(api)).toHaveLength(0);
  });

  it('retries with the same clientId and changes nothing when nothing was edited', async () => {
    const { api, user } = await failFirstSave();
    await user.click(button('Create ride'));
    await heading('Night loop');
    const [first, second] = api.sent('POST', '/rides');
    expect(second!.body.clientId).toBe(first!.body.clientId);
    expect(api.ride.id).toBe(2);
    expect(writes(api)).toHaveLength(0);
    expect(notice()).toBe('Na-create na ang ride.');
  });

  it('brings the saved ride up to what was edited before the retry', async () => {
    const { api, user } = await failFirstSave();
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'Night loop 2');
    fireEvent.change(field('Date'), { target: { value: '2026-12-21' } });
    await tick(user, /Bea Santos/);
    await tick(user, /Carlo Dizon/);
    await user.selectOptions(field('Payer'), '4');
    await user.click(button('Create ride'));
    await heading('Night loop 2');
    expect(api.ride).toMatchObject({ id: 2, name: 'Night loop 2', date: '2026-12-21', payerId: 4 });
    expect([...api.memberIds].sort()).toEqual([1, 3, 4]);
    expect(api.sent('PATCH', '/rides/2').map((call) => call.body)).toEqual([
      { name: 'Night loop 2', date: '2026-12-21' },
      { payerId: 4 },
    ]);
    expect(notice()).toBe('Na-create na ang ride.');
  });

  it('says the payer was not changed when it had already passed to someone else', async () => {
    const { api, user } = await failFirstSave({ payer: '2', others: [] });
    await user.selectOptions(field('Payer'), '1');
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'Day loop');
    await user.click(button('Create ride'));
    await heading('Day loop');
    expect(api.ride.payerId).toBe(2);
    expect(api.sent('PATCH', '/rides/2').map((call) => call.body)).toEqual([{ name: 'Day loop' }]);
    expect(notice()).toBe('Na-create ang ride, pero hindi nabago ang: payer, dahil si Bea Santos (@bea_s) lang ang puwedeng magpalit nito ngayon.');
    expect(document.querySelector('.notice svg circle')).not.toBeNull();
  });

  it('keeps comparing on a later retry when a follow-up request fails', async () => {
    const { api, user } = await failFirstSave();
    await tick(user, /Carlo Dizon/);
    let down = true;
    api.override = (call) => (call.method === 'PUT' && down ? Promise.reject(new TypeError('offline')) : undefined);
    await user.click(button('Create ride'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    down = false;
    await user.click(button('Create ride'));
    await heading('Night loop');
    expect([...api.memberIds].sort()).toEqual([1, 2, 3]);
    expect(new Set(api.sent('POST', '/rides').map((call) => call.body.clientId)).size).toBe(1);
  });

  it('says so when a member to be removed already has expenses', async () => {
    const { api, user } = await failFirstSave();
    await tick(user, /Bea Santos/);
    api.override = (call) =>
      call.method === 'PUT' ? refuse(409, 'member_has_expenses', "Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.") : undefined;
    await user.click(button('Create ride'));
    await heading('Night loop');
    expect(notice()).toBe('Na-create ang ride, pero hindi nabago ang: members, dahil may expenses na ang isa sa tatanggalin.');
  });

  it('does not suggest creating it again when the ride was closed meanwhile', async () => {
    const { api, user } = await failFirstSave();
    api.ride.status = 'closed';
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'Late name');
    await user.click(button('Create ride'));
    await heading('Closed na ang ride na ito.');
    const main = within(document.querySelector('main')!);
    expect(main.getByText('Ride: Late name')).toBeTruthy();
    expect(
      main.getByText("Na-create na ang ride, kaya huwag nang gumawa ulit. I-reopen ang ride, tapos baguhin sa ride page."),
    ).toBeTruthy();
  });

  it('keeps the clientId across a session that ended, and still compares', async () => {
    const { api, user } = await failFirstSave();
    await user.clear(field('Ride name'));
    await user.type(field('Ride name'), 'After login');
    api.me = null;
    await user.click(button('Create ride'));
    await heading('Na-log out ka na');
    await user.click(screen.getByRole('link', { name: 'Log in again' }));
    await user.type(await screen.findByLabelText('Username'), 'Andoy');
    await user.type(field('Password'), 'sample-pass');
    await user.click(button('Log in'));
    await heading('New ride');
    expect(field('Ride name').value).toBe('After login');
    await user.click(button('Create ride'));
    await heading('After login');
    expect(new Set(api.sent('POST', '/rides').map((call) => call.body.clientId)).size).toBe(1);
    expect(api.ride.id).toBe(2);
  });

  it("leaves the payer's changes alone when the creator changed nothing", async () => {
    const { api, user } = await failFirstSave({ payer: '2', others: [] });
    payerChanges(api);
    await user.click(button('Create ride'));
    await heading('Night loop (Bea)');
    expect(writes(api)).toHaveLength(0);
    expect([...api.memberIds].sort()).toEqual([1, 2, 3]);
    expect(notice()).toBe('Na-create na ang ride.');
  });

  it("writes only what the creator changed, on top of the payer's changes", async () => {
    const { api, user } = await failFirstSave({ payer: '2', others: [] });
    payerChanges(api);
    fireEvent.change(field('Date'), { target: { value: '2026-12-21' } });
    await tick(user, /Dina Lopez/);
    await user.click(button('Create ride'));
    await heading('Night loop (Bea)');
    expect(api.sent('PATCH', '/rides/2').map((call) => call.body)).toEqual([{ date: '2026-12-21' }]);
    expect([...api.memberIds].sort()).toEqual([1, 2, 3, 4]);
    expect(api.ride.payerId).toBe(2);
    expect(notice()).toBe('Na-create na ang ride.');
  });

  it('says nothing about a payer the creator never changed', async () => {
    const { api, user } = await failFirstSave({ payer: '2', others: [] });
    api.ride.payerId = 3;
    api.memberIds = [1, 2, 3];
    await user.click(button('Create ride'));
    await heading('Night loop');
    expect(writes(api)).toHaveLength(0);
    expect(api.ride.payerId).toBe(3);
    expect(notice()).toBe('Na-create na ang ride.');
  });

  it('takes back a change that reached the ride before a later request failed', async () => {
    const { api, user } = await failFirstSave();
    await retype(user, 'Wrong name');
    await tick(user, /Carlo Dizon/);
    let down = true;
    api.override = (call) => (call.method === 'PUT' && down ? Promise.reject(new TypeError('offline')) : undefined);
    await user.click(button('Create ride'));
    await screen.findByText("Hindi na-save. Check your connection, then try ulit.");
    expect(api.ride.name).toBe('Wrong name');
    down = false;
    await retype(user, 'Night loop');
    await user.click(button('Create ride'));
    await heading('Night loop');
    expect(api.ride.name).toBe('Night loop');
    expect([...api.memberIds].sort()).toEqual([1, 2, 3]);
  });

  it('gives the payer and the members one reason when neither can change', async () => {
    const { api, user } = await failFirstSave();
    await tick(user, /Bea Santos/);
    await user.selectOptions(field('Payer'), '3');
    api.override = (call) =>
      call.method === 'PUT' ? refuse(409, 'member_has_expenses', "Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.") : undefined;
    await user.click(button('Create ride'));
    await heading('Night loop');
    expect(notice()).toBe(
      'Na-create ang ride, pero hindi nabago ang: payer at members, dahil may expenses na ang isa sa tatanggalin.',
    );
  });

  it('reports the members when keeping the old payer would pass the limit', () =>
    withBigGroup(async () => {
      const { api, user } = await failFirstSave({ payer: '2', others: [] });
      await user.selectOptions(field('Payer'), '1');
      // Bea is unticked now; the creator and 49 others make 50.
      tickIds(range(3, 51));
      await user.click(button('Create ride'));
      await heading('Night loop');
      expect(api.sent('PUT', '/rides/2/members')).toHaveLength(0);
      expect(notice()).toBe(
        'Na-create ang ride, pero hindi nabago ang: members, dahil hanggang 50 lang sa isang ride; ' +
          'payer, dahil si Bea Santos (@bea_s) lang ang puwedeng magpalit nito ngayon.',
      );
    }));

  it("reports the members when the payer's additions and the creator's pass the limit", () =>
    withBigGroup(async () => {
      const { api, user } = await failFirstSave({ payer: '2', others: [] });
      payerChanges(api, range(6, 35));
      tickIds(range(36, 55));
      await user.click(button('Create ride'));
      await heading('Night loop (Bea)');
      expect(api.sent('PUT', '/rides/2/members')).toHaveLength(0);
      expect(notice()).toBe('Na-create ang ride, pero hindi nabago ang: members, dahil hanggang 50 lang sa isang ride.');
    }));
});
