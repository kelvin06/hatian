import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { count } from './helpers';
import { addExpense, as, expenseBody, invariantBreaks, makeRide, newClientId, makeUser, snapshot, type User } from './ride-helpers';

type Fixture = Awaited<ReturnType<typeof makeRide>>;

const routes = (rideId: number | string, expenseId: number | string): [string, string][] => [
  ['GET', `/api/rides/${rideId}`],
  ['PATCH', `/api/rides/${rideId}`],
  ['DELETE', `/api/rides/${rideId}`],
  ['PUT', `/api/rides/${rideId}/members`],
  ['POST', `/api/rides/${rideId}/expenses`],
  ['PATCH', `/api/expenses/${expenseId}`],
  ['DELETE', `/api/expenses/${expenseId}`],
];
const ALL_ROUTES: [string, string][] = [['GET', '/api/rides'], ['POST', '/api/rides'], ...routes(1, 1)];

const membersOf = async (rideId: number) =>
  (
    await env.DB.prepare('SELECT user_id AS u, position AS p FROM ride_members WHERE ride_id = ? ORDER BY position')
      .bind(rideId)
      .all<{ u: number; p: number }>()
  ).results;
const order = async (rideId: number) => (await membersOf(rideId)).map((m) => m.u);
const close = (f: Fixture) => as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { status: 'closed' });

describe('auth and access', () => {
  it('needs a session on all routes and an Origin on all writes', async () => {
    const f = await makeRide();
    await addExpense(f.author, f.rideId, [f.author.id]);
    const before = await snapshot();
    expect(ALL_ROUTES).toHaveLength(9);
    for (const [method, path] of ALL_ROUTES) {
      expect((await as(null, method, path)).status, `${method} ${path}`).toBe(401);
      if (method === 'GET') continue;
      expect((await as(f.payer, method, path, {}, { origin: null })).status).toBe(403);
      expect((await as(f.payer, method, path, {}, { origin: 'https://evil.test' })).status).toBe(403);
    }
    await env.DB.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    for (const [method, path] of ALL_ROUTES) expect((await as(f.payer, method, path)).status).toBe(401);
    expect(await snapshot()).toBe(before);
  });

  it.each(['open', 'closed'])('gives non-members the same 404 as unknown ids (%s ride)', async (status) => {
    const f = await makeRide();
    const expense = await addExpense(f.author, f.rideId, [f.author.id]);
    if (status === 'closed') await close(f);
    const before = await snapshot();
    const unknown = (await as(f.outsider, 'GET', '/api/rides/999999')).json;
    for (const user of [f.outsider, f.admin]) {
      for (const [method, path] of [...routes(f.rideId, expense.id), ...routes(999999, 999999), ...routes('abc', '1.5')]) {
        for (const options of [{}, { raw: 'not json' }]) {
          const response = await as(user, method, path, method === 'GET' ? undefined : { name: '' }, method === 'GET' ? {} : options);
          expect(response.status, `${method} ${path}`).toBe(404);
          expect(response.json).toEqual(unknown);
        }
      }
    }
    expect(await snapshot()).toBe(before);
  });
});

describe('create and read', () => {
  it('orders members creator, payer, then as requested, without repeats', async () => {
    const [c, p, x, y] = [await makeUser('cc'), await makeUser('pp'), await makeUser('xx'), await makeUser('yy')];
    const response = await as(c, 'POST', '/api/rides', {
      clientId: newClientId(),
      name: '  Baler ',
      date: '2027-03-01',
      payerId: p.id,
      memberIds: [y.id, p.id, x.id, y.id],
    });
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ id: 1, name: 'Baler', date: '2027-03-01', status: 'open', createdBy: c.id, payerId: p.id });
    expect(await membersOf(1)).toEqual([c.id, p.id, y.id, x.id].map((u, i) => ({ u, p: i + 1 })));

    const self = await as(c, 'POST', '/api/rides', { clientId: newClientId(), name: 'n'.repeat(60), date: '1999-01-01', payerId: c.id, memberIds: [] });
    expect(await order(self.json.id)).toEqual([c.id]);
  });

  it('validates input and writes nothing', async () => {
    const user = await makeUser('solo');
    const valid = { clientId: newClientId(), name: 'Ride', date: '2026-02-28', payerId: user.id, memberIds: [] };
    const cases: [Record<string, unknown>, string, string][] = [
      [{ name: '' }, 'name', 'Ilagay ang ride name.'],
      [{ name: '   ' }, 'name', 'Ilagay ang ride name.'],
      [{ name: 'n'.repeat(61) }, 'name', 'Ilagay ang ride name.'],
      [{ name: 5 }, 'name', 'Ilagay ang ride name.'],
      [{ date: '2026-02-30' }, 'date', 'Pumili ng date.'],
      [{ date: '02/02/2026' }, 'date', 'Pumili ng date.'],
      [{ date: undefined }, 'date', 'Pumili ng date.'],
      [{ payerId: '1' }, 'payerId', 'Piliin kung sino ang payer.'],
      [{ payerId: 999 }, 'payerId', 'Pumili mula sa list.'],
      [{ memberIds: [999] }, 'memberIds', 'Pumili mula sa list.'],
      [{ memberIds: 'x' }, 'memberIds', 'Pumili mula sa list.'],
    ];
    for (const [change, field, message] of cases) {
      const response = await as(user, 'POST', '/api/rides', { ...valid, ...change });
      expect(response.status).toBe(400);
      expect(response.json.error.fields[field]).toBe(message);
    }
    for (const raw of ['nope', '[]', JSON.stringify({ ...valid, name: 'x'.repeat(20000) })]) {
      expect((await as(user, 'POST', '/api/rides', undefined, { raw })).json.error.code).toBe('validation');
    }
    expect(await count('rides')).toBe(0);
  });

  it('allows 50 members after auto-add, not 51, and splits among all 50', async () => {
    const creator = await makeUser('boss');
    const others: User[] = [];
    for (let i = 0; i < 50; i += 1) others.push(await makeUser(`u${i}`));
    const ids = others.map((u) => u.id);
    const body = { clientId: newClientId(), name: 'Big', date: '2026-01-01', payerId: creator.id };
    expect((await as(creator, 'POST', '/api/rides', { ...body, memberIds: ids })).status).toBe(400);
    const ride = await as(creator, 'POST', '/api/rides', { ...body, memberIds: ids.slice(0, 49) });
    expect(ride.status).toBe(200);
    const rideId = ride.json.id;
    const all = [creator.id, ...ids.slice(0, 49)];
    expect((await as(creator, 'PUT', `/api/rides/${rideId}/members`, { memberIds: [...all, ids[49]] })).status).toBe(400);
    const expense = await addExpense(creator, rideId, all, { amountCentavos: 99999999 });
    expect(expense.json.shares).toHaveLength(50);
    const patched = await as(creator, 'PATCH', `/api/expenses/${expense.id}`, { amountCentavos: 1 });
    expect(patched.json.shares.map((s: { shareCentavos: number }) => s.shareCentavos)).toEqual([1, ...Array(49).fill(0)]);
    expect((await as(creator, 'PUT', `/api/rides/${rideId}/members`, { memberIds: all })).json).toHaveLength(50);
    expect(await invariantBreaks()).toBe(0);
  });

  it('returns the ride detail with usernames, totals and can flags per role', async () => {
    const f = await makeRide();
    await addExpense(f.author, f.rideId, [f.author.id, f.member.id], { amountCentavos: 3 });
    const expected = [
      [f.creator, true, false, false],
      [f.payer, true, true, true],
      [f.member, false, false, false],
      [f.author, false, false, true],
    ] as const;
    for (const [user, manage, changePayer, canEdit] of expected) {
      const { status, json } = await as(user, 'GET', `/api/rides/${f.rideId}`);
      expect(status).toBe(200);
      expect(json.can).toEqual({ manage, changePayer });
      expect(json.ride).toEqual({ id: f.rideId, name: 'Tagaytay', date: '2026-12-20', status: 'open', createdBy: f.creator.id, payerId: f.payer.id });
      expect(json.members[2]).toEqual({ userId: f.member.id, username: 'member', displayName: 'Name member', position: 3, totalCentavos: 2 });
      expect(json.expenses[0]).toEqual({
        id: 1,
        category: 'food',
        description: 'Lunch',
        amountCentavos: 3,
        createdBy: f.author.id,
        createdByName: 'Name author',
        shares: [
          { userId: f.member.id, shareCentavos: 2 },
          { userId: f.author.id, shareCentavos: 1 },
        ],
        canEdit,
      });
      expect(JSON.stringify(json)).not.toMatch(/password|token/i);
    }
    await close(f);
    const closed = (await as(f.payer, 'GET', `/api/rides/${f.rideId}`)).json;
    expect(closed.can).toEqual({ manage: true, changePayer: false });
    expect(closed.expenses[0].canEdit).toBe(false);
  });

  it('lists only my rides, newest ride date first, with my totals', async () => {
    const f = await makeRide();
    expect((await as(f.outsider, 'GET', '/api/rides')).json).toEqual({ rides: [], myTotalCentavos: 0 });
    const newer = (await as(f.member, 'POST', '/api/rides', { clientId: newClientId(), name: 'Newer', date: '2026-12-25', payerId: f.member.id, memberIds: [] })).json.id;
    const older = (await as(f.member, 'POST', '/api/rides', { clientId: newClientId(), name: 'Older', date: '2026-01-01', payerId: f.member.id, memberIds: [] })).json.id;
    await addExpense(f.payer, f.rideId, [f.member.id, f.payer.id], { amountCentavos: 101 });
    await addExpense(f.payer, f.rideId, [f.payer.id], { amountCentavos: 50 });
    await addExpense(f.member, newer, [f.member.id], { amountCentavos: 7 });
    const { json } = await as(f.member, 'GET', '/api/rides');
    expect(json.rides.map((r: { id: number }) => r.id)).toEqual([newer, f.rideId, older]);
    expect(json.rides[1]).toEqual({ id: f.rideId, name: 'Tagaytay', date: '2026-12-20', status: 'open', totalCentavos: 151, myShareCentavos: 50, payerId: f.payer.id, payerName: 'Name payer', payerUsername: 'payer' });
    expect(json.myTotalCentavos).toBe(57);
    const none = (await as(f.author, 'GET', '/api/rides')).json;
    expect(none.rides).toHaveLength(1);
    expect(none.myTotalCentavos).toBe(0);
  });
});

describe('payer in the rides list', () => {
  const list = async (user: User) => (await as(user, 'GET', '/api/rides')).json;
  const newRide = async (user: User, name: string, date: string, payerId: number, memberIds: number[] = []) =>
    (await as(user, 'POST', '/api/rides', { clientId: newClientId(), name, date, payerId, memberIds })).json.id as number;
  const payerOf = (id: number, username: string) => ({ payerId: id, payerName: `Name ${username}`, payerUsername: username });

  it('gives each ride its own payer, including the caller, and no other user data', async () => {
    const f = await makeRide();
    const mine = await newRide(f.member, 'Mine', '2026-12-20', f.member.id);
    const theirs = await newRide(f.author, 'Theirs', '2026-12-20', f.author.id, [f.member.id]);
    const { rides } = await list(f.member);
    const base = { date: '2026-12-20', status: 'open', totalCentavos: 0, myShareCentavos: 0 };
    // Same ride date: newest id first, one row per ride.
    expect(rides).toEqual([
      { id: theirs, name: 'Theirs', ...base, ...payerOf(f.author.id, 'author') },
      { id: mine, name: 'Mine', ...base, ...payerOf(f.member.id, 'member') },
      { id: f.rideId, name: 'Tagaytay', ...base, ...payerOf(f.payer.id, 'payer') },
    ]);
  });

  it('shows a new payer at once, and keeps the fields on a closed ride', async () => {
    const f = await makeRide();
    await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { payerId: f.member.id });
    expect((await list(f.creator)).rides[0]).toMatchObject(payerOf(f.member.id, 'member'));
    await as(f.member, 'PATCH', `/api/rides/${f.rideId}`, { status: 'closed' });
    expect((await list(f.creator)).rides[0]).toMatchObject({ status: 'closed', ...payerOf(f.member.id, 'member') });
  });

  it('hides the ride and its payer from non-members and removed members', async () => {
    const f = await makeRide();
    await addExpense(f.payer, f.rideId, [f.payer.id], { amountCentavos: 100 });
    const empty = { rides: [], myTotalCentavos: 0 };
    expect(await list(f.outsider)).toEqual(empty);
    expect(await list(f.admin)).toEqual(empty);
    expect((await list(f.member)).rides).toHaveLength(1);
    expect((await as(f.creator, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.author.id] })).status).toBe(200);
    expect(await list(f.member)).toEqual(empty);
  });

  // The payer's row shows total - myShare: it must be exactly what the others' shares add up to.
  it('keeps total minus my share equal to the shares of the others, in whole centavos', async () => {
    const f = await makeRide();
    const three = [f.payer.id, f.member.id, f.author.id];
    await addExpense(f.payer, f.rideId, three, { amountCentavos: 10_000 });
    await addExpense(f.member, f.rideId, [f.member.id, f.author.id], { amountCentavos: 1 });
    await addExpense(f.author, f.rideId, [f.payer.id], { amountCentavos: 99 });
    await addExpense(f.payer, f.rideId, three, { amountCentavos: 100_000_000 });
    const detail = (await as(f.payer, 'GET', `/api/rides/${f.rideId}`)).json;
    for (const user of [f.payer, f.member, f.author, f.creator]) {
      const [row] = (await list(user)).rides;
      const others = (detail.members as { userId: number; totalCentavos: number }[])
        .filter((m) => m.userId !== user.id)
        .reduce((sum, m) => sum + m.totalCentavos, 0);
      expect(row.totalCentavos).toBe(100_010_100);
      expect(row.totalCentavos - row.myShareCentavos).toBe(others);
      expect(Number.isInteger(row.myShareCentavos)).toBe(true);
    }
    // A member in no split owes nothing and is still shown the payer.
    expect((await list(f.creator)).rides[0]).toMatchObject({ myShareCentavos: 0, ...payerOf(f.payer.id, 'payer') });
  });

  it('tells apart payers with the same display name by username', async () => {
    const f = await makeRide();
    await env.DB.prepare("UPDATE users SET display_name = 'Jun' WHERE id IN (?, ?)").bind(f.payer.id, f.author.id).run();
    await newRide(f.member, 'Other', '2026-12-25', f.author.id, [f.creator.id]);
    const { rides } = await list(f.member);
    expect(rides.map((r: { payerName: string; payerUsername: string }) => [r.payerName, r.payerUsername])).toEqual([
      ['Jun', 'author'],
      ['Jun', 'payer'],
    ]);
  });
});

describe('ride changes', () => {
  it('follows the permission table', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}`;
    const before = await snapshot();
    const managerOnly: [string, string, unknown][] = [
      ['PATCH', path, { name: 'x' }],
      ['PATCH', path, { date: '2026-01-01' }],
      ['PATCH', path, { status: 'closed' }],
      ['PATCH', path, { status: 'open' }],
      ['PATCH', path, {}],
      ['PATCH', path, { payerId: f.member.id }],
      ['PUT', `${path}/members`, { memberIds: [] }],
      ['DELETE', path, undefined],
    ];
    for (const user of [f.member, f.author]) {
      for (const [method, url, body] of managerOnly) expect((await as(user, method, url, body)).status).toBe(403);
    }
    expect(await snapshot()).toBe(before);
    for (const user of [f.creator, f.payer]) {
      expect((await as(user, 'PATCH', path, { name: `By ${user.id}`, date: '2026-05-05' })).json.name).toBe(`By ${user.id}`);
      expect((await as(user, 'PATCH', path, { status: 'closed' })).json.status).toBe('closed');
      expect((await as(user, 'PATCH', path, { status: 'open' })).json.status).toBe('open');
      expect((await as(user, 'PUT', `${path}/members`, { memberIds: [f.member.id, f.author.id] })).status).toBe(200);
    }
    expect((await as(f.creator, 'DELETE', path)).status).toBe(204);
    expect(await count('ride_members')).toBe(0);
  });

  it('lets only the current payer change the payer', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}`;
    const before = await snapshot();
    for (const body of [{ payerId: f.creator.id }, { payerId: f.payer.id }, { payerId: f.member.id, name: 'x' }]) {
      expect((await as(f.creator, 'PATCH', path, body)).status).toBe(403);
    }
    for (const payerId of [f.outsider.id, 999, 'x']) {
      expect((await as(f.payer, 'PATCH', path, { payerId, name: 'x' })).status).toBe(400);
    }
    expect(await snapshot()).toBe(before);
    // Payer who is not the creator: the guard must judge the ride as it was.
    const changed = await as(f.payer, 'PATCH', path, { payerId: f.member.id, name: 'New', status: 'closed' });
    expect(changed.json).toMatchObject({ payerId: f.member.id, name: 'New', status: 'closed' });
    expect((await as(f.payer, 'PATCH', path, { status: 'open' })).status).toBe(403);
    expect((await as(f.member, 'PATCH', path, { status: 'open' })).status).toBe(200);
  });

  it('sets and clears closed_at and refuses every other write while closed', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}`;
    const expense = await addExpense(f.author, f.rideId, [f.author.id]);
    const closedAt = async () => (await env.DB.prepare('SELECT closed_at AS v FROM rides').first<{ v: string | null }>())!.v;
    await close(f);
    expect(await closedAt()).toMatch(/^\d{4}-/);
    const before = await snapshot();
    const writes: [string, string, unknown][] = [
      ['PATCH', path, { name: 'x' }],
      ['PATCH', path, { status: 'closed' }],
      ['PATCH', path, { status: 'open', name: 'x' }],
      ['PATCH', path, { payerId: f.member.id }],
      ['PATCH', path, { status: 'nope' }],
      ['PUT', `${path}/members`, { memberIds: [] }],
      ['DELETE', path, undefined],
      ['POST', `${path}/expenses`, expenseBody([f.payer.id])],
      ['PATCH', `/api/expenses/${expense.id}`, { description: 'x' }],
      ['DELETE', `/api/expenses/${expense.id}`, undefined],
    ];
    for (const [method, url, body] of writes) {
      expect((await as(f.payer, method, url, body)).json.error.code, `${method} ${url}`).toBe('ride_closed');
    }
    // 403 before 409 before 400.
    expect((await as(f.member, 'PUT', `${path}/members`, undefined, { raw: 'x' })).status).toBe(403);
    expect((await as(f.member, 'PATCH', path, undefined, { raw: 'x' })).status).toBe(403);
    expect((await as(f.creator, 'PATCH', path, { status: 'open', payerId: f.member.id })).status).toBe(403);
    for (const [method, url] of [['PUT', `${path}/members`], ['PATCH', path], ['POST', `${path}/expenses`], ['PATCH', `/api/expenses/${expense.id}`]] as const) {
      expect((await as(f.payer, method, url, undefined, { raw: 'x' })).status).toBe(409);
    }
    expect(await snapshot()).toBe(before);
    expect((await as(f.creator, 'PATCH', path, { status: 'open' })).status).toBe(200);
    expect(await closedAt()).toBeNull();
    expect((await as(f.payer, 'PATCH', path, { status: 'nope' })).status).toBe(400);
  });

  it('keeps positions, creator and payer through member changes', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}/members`;
    const expense = await addExpense(f.payer, f.rideId, [f.payer.id, f.creator.id], { amountCentavos: 3 });
    const extra = await makeUser('extra');

    const added = await as(f.creator, 'PUT', path, { memberIds: [extra.id, f.outsider.id, f.member.id] });
    expect(added.status).toBe(200);
    expect(added.json.map((m: { userId: number }) => m.userId)).toEqual([f.creator.id, f.payer.id, f.member.id, extra.id, f.outsider.id]);
    expect(added.json[0]).toEqual({ userId: f.creator.id, username: 'creator', displayName: 'Name creator', position: 1, totalCentavos: 2 });
    // New members get no share of old expenses.
    expect(added.json[3].totalCentavos).toBe(0);

    await as(f.creator, 'PUT', path, { memberIds: [f.member.id, f.outsider.id] });
    await as(f.creator, 'PUT', path, { memberIds: [f.member.id, f.outsider.id, extra.id] });
    expect(await order(f.rideId)).toEqual([f.creator.id, f.payer.id, f.member.id, f.outsider.id, extra.id]);

    const reordered = await as(f.payer, 'PATCH', `/api/expenses/${expense.id}`, { memberIds: [extra.id, f.outsider.id, f.member.id], amountCentavos: 4 });
    expect(reordered.json.shares).toEqual([
      { userId: f.member.id, shareCentavos: 2 },
      { userId: f.outsider.id, shareCentavos: 1 },
      { userId: extra.id, shareCentavos: 1 },
    ]);
    // A new payer keeps the position they had.
    await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { payerId: extra.id });
    const after = await addExpense(extra, f.rideId, [extra.id, f.creator.id], { amountCentavos: 1 });
    expect(after.json.shares[0]).toEqual({ userId: f.creator.id, shareCentavos: 1 });
    expect((await as(f.creator, 'PUT', path, { memberIds: [999] })).status).toBe(400);
    expect((await as(f.creator, 'PUT', path, {})).status).toBe(400);
    expect(await invariantBreaks()).toBe(0);
  });

  it('refuses to remove a member who has a share or created an expense', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}/members`;
    // member holds a zero share; author only creates.
    const expense = await addExpense(f.author, f.rideId, [f.payer.id, f.member.id], { amountCentavos: 1 });
    const before = await snapshot();
    for (const memberIds of [[f.author.id], [f.member.id], [f.author.id, f.outsider.id]]) {
      const response = await as(f.creator, 'PUT', path, { memberIds });
      expect(response.status).toBe(409);
      expect(response.json.error).toEqual({ code: 'member_has_expenses', message: "Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito." });
    }
    expect(await snapshot()).toBe(before);
    await as(f.payer, 'PATCH', `/api/expenses/${expense.id}`, { memberIds: [f.payer.id] });
    expect((await as(f.creator, 'PUT', path, { memberIds: [f.author.id] })).status).toBe(200);
    expect(await order(f.rideId)).toEqual([f.creator.id, f.payer.id, f.author.id]);
    // The old payer is an ordinary member after a change, and removable without expenses.
    await as(f.payer, 'PATCH', `/api/expenses/${expense.id}`, { memberIds: [f.author.id] });
    await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { payerId: f.creator.id });
    expect((await as(f.creator, 'PUT', path, { memberIds: [f.author.id] })).status).toBe(200);
    expect(await order(f.rideId)).toEqual([f.creator.id, f.author.id]);
  });

  it('deletes only rides without expenses', async () => {
    const f = await makeRide();
    await addExpense(f.author, f.rideId, [f.author.id]);
    const response = await as(f.payer, 'DELETE', `/api/rides/${f.rideId}`);
    expect(response.status).toBe(409);
    expect(response.json.error.code).toBe('ride_has_expenses');
    expect(await count('expenses')).toBe(1);
  });
});
