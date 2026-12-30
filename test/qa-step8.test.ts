/**
 * Step 8 QA: split accuracy and the role table, end to end through HTTP.
 * Expected values come from the spec and from the oracle below, never from split.ts.
 */
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { parseAmount, peso } from '../src/client/money';
import { splitAmount } from '../src/worker/split';
import { addExpense, as, expenseBody, makeUser, newClientId, snapshot, type User } from './ride-helpers';

/** Spec split rule written another way: the i-th of n people (join order) pays floor((amount+n-1-i)/n). */
const oracle = (amount: number, inOrder: number[]) =>
  inOrder.map((userId, i) => ({ userId, shareCentavos: Math.floor((amount + inOrder.length - 1 - i) / inOrder.length) }));

const newRide = async (creator: User, payer: User, members: number[], name = 'Ride') =>
  (await as(creator, 'POST', '/api/rides', { clientId: newClientId(), name, date: '2026-12-20', payerId: payer.id, memberIds: members })).json
    .id as number;

const detail = async (user: User, rideId: number) => (await as(user, 'GET', `/api/rides/${rideId}`)).json;

const makeUsers = async (n: number, prefix = 'u') => {
  const out: User[] = [];
  for (let i = 0; i < n; i += 1) out.push(await makeUser(`${prefix}${i}`, i === 0 && prefix === 'u'));
  return out;
};

/** S6: whole-database invariant. */
async function brokenRows() {
  const q = async (sql: string) => (await env.DB.prepare(sql).all()).results.length;
  return {
    sum: await q(`SELECT e.id FROM expenses e WHERE COALESCE((SELECT SUM(share_centavos) FROM expense_shares s
      WHERE s.expense_id = e.id),0) <> e.amount_centavos`),
    noShares: await q('SELECT id FROM expenses e WHERE NOT EXISTS (SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id)'),
    nonMember: await q(`SELECT 1 FROM expense_shares s JOIN expenses e ON e.id=s.expense_id WHERE NOT EXISTS
      (SELECT 1 FROM ride_members m WHERE m.ride_id=e.ride_id AND m.user_id=s.user_id)`),
    duplicatePosition: await q('SELECT 1 FROM ride_members GROUP BY ride_id, position HAVING COUNT(*)>1'),
  };
}
const CLEAN = { sum: 0, noShares: 0, nonMember: 0, duplicatePosition: 0 };

describe('split accuracy', () => {
  it('S1 worked examples from the spec', async () => {
    const [a, b, c, d] = (await makeUsers(4)) as [User, User, User, User];
    const ride = await newRide(a, a, [b.id, c.id, d.id]);
    const all = [a.id, b.id, c.id, d.id];
    await addExpense(a, ride, all, { amountCentavos: 400000, category: 'transient' });
    await addExpense(a, ride, all, { amountCentavos: 150000 });
    await addExpense(a, ride, [c.id, a.id, b.id], { amountCentavos: 100000, category: 'liquor' });
    let view = await detail(a, ride);
    const shares = view.expenses.map((e: any) => e.shares.map((s: any) => s.shareCentavos));
    expect(shares).toEqual([[100000, 100000, 100000, 100000], [37500, 37500, 37500, 37500], [33334, 33333, 33333]]);
    expect(view.members.map((m: any) => m.totalCentavos)).toEqual([170834, 170833, 170833, 137500]);
    expect(650000 - view.members[0].totalCentavos).toBe(479166);
    for (const [i, user] of [a, b, c, d].entries()) {
      const list = (await as(user, 'GET', '/api/rides')).json;
      expect(list.rides[0].totalCentavos).toBe(650000);
      expect(list.rides[0].myShareCentavos).toBe([170834, 170833, 170833, 137500][i]);
      expect(list.myTotalCentavos).toBe([170834, 170833, 170833, 137500][i]);
    }
    const unticked = await addExpense(a, ride, [b.id, c.id], { amountCentavos: 90000 });
    expect(unticked.json.shares).toEqual([{ userId: b.id, shareCentavos: 45000 }, { userId: c.id, shareCentavos: 45000 }]);
    const tiny = await addExpense(a, ride, [a.id, b.id, c.id], { amountCentavos: 2 });
    expect(tiny.json.shares.map((s: any) => s.shareCentavos)).toEqual([1, 1, 0]);
    view = await detail(b, ride);
    expect(view.members.reduce((n: number, m: any) => n + m.totalCentavos, 0)).toBe(650000 + 90000 + 2);
    expect(await brokenRows()).toEqual(CLEAN);
  });

  it('S2 boundaries and refused amounts', async () => {
    const users = await makeUsers(51);
    const [a] = users as [User];
    const ids = users.slice(0, 50).map((u) => u.id);
    const big = await newRide(a, a, ids);
    const solo = await newRide(a, a, []);
    for (const [ride, who] of [[big, ids], [solo, [a.id]]] as [number, number[]][]) {
      for (const amount of [1, 49, 50, 51, 99999999, 100000000]) {
        const res = await addExpense(a, ride, who, { amountCentavos: amount });
        expect(res.status).toBe(200);
        expect(res.json.shares).toEqual(oracle(amount, who));
      }
    }
    const three = await addExpense(a, big, ids.slice(0, 3), { amountCentavos: 100000000 });
    expect(three.json.shares.map((s: any) => s.shareCentavos)).toEqual([33333334, 33333333, 33333333]);

    const tooBig = await as(a, 'POST', '/api/rides', {
      clientId: newClientId(),
      name: 'x', date: '2026-01-01', payerId: a.id, memberIds: users.map((u) => u.id),
    });
    expect(tooBig.status).toBe(400);
    const put = await as(a, 'PUT', `/api/rides/${big}/members`, { memberIds: users.map((u) => u.id) });
    expect(put.status).toBe(400);

    const before = await snapshot();
    const target = three.json.id;
    for (const amount of [0, -1, 100000001, 1.5, '100', null, true, [5], 1e300, undefined]) {
      const res = await as(a, 'POST', `/api/rides/${big}/expenses`, expenseBody(ids, { amountCentavos: amount }));
      expect([amount, res.status]).toEqual([amount, 400]);
      expect(res.json.error.fields.amountCentavos).toBe('Mag-enter ng amount mula ₱0.01 hanggang ₱1,000,000.00.');
      if (amount !== undefined) {
        expect((await as(a, 'PATCH', `/api/expenses/${target}`, { amountCentavos: amount })).status).toBe(400);
      }
    }
    for (const memberIds of [[], [users[50]!.id], [a.id, 99999], 'x', [1.5], null]) {
      expect((await as(a, 'POST', `/api/rides/${big}/expenses`, expenseBody([], { memberIds }))).status).toBe(400);
      expect((await as(a, 'PATCH', `/api/expenses/${target}`, { memberIds })).status).toBe(400);
    }
    expect(await snapshot()).toBe(before);
    expect(await brokenRows()).toEqual(CLEAN);
  }, 60_000);

  it('S3/S4/S5 seeded random rides: shares, totals, list, order and client preview', async () => {
    const SEED = 20261230;
    let state = SEED;
    const rnd = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const users = await makeUsers(12);
    const shuffle = <T>(list: T[]) => {
      const a = [...list];
      for (let i = a.length - 1; i > 0; i -= 1) {
        const j = rnd(i + 1);
        [a[i], a[j]] = [a[j]!, a[i]!];
      }
      return a;
    };
    const amountFor = () => [1 + rnd(20), 1 + rnd(1000000), 1 + rnd(100000000)][rnd(3)]!;
    let checked = 0;

    for (let r = 0; r < 12; r += 1) {
      const [creator, payer0, ...rest] = shuffle(users) as User[];
      let payer = rnd(4) === 0 ? creator! : payer0!;
      const requested = shuffle(rest).slice(0, rnd(8)).map((u) => u.id);
      const ride = await newRide(creator!, payer, requested, `R${r}`);
      let order = [...new Set([creator!.id, payer.id, ...requested])];
      const model = new Map<number, { amount: number; who: number[]; by: number }>();

      for (let step = 0; step < 14; step += 1) {
        const op = rnd(8);
        const used = new Set([creator!.id, payer.id, ...[...model.values()].flatMap((e) => [...e.who, e.by])]);
        const ids = [...model.keys()];
        if (op <= 2 || (op <= 4 && ids.length === 0)) {
          const who = shuffle(order).slice(0, 1 + rnd(order.length));
          const amount = amountFor();
          const res = await addExpense(payer, ride, who, { amountCentavos: amount });
          expect(res.status).toBe(200);
          model.set(res.id, { amount, who, by: payer.id });
        } else if (op === 3) {
          const id = ids[rnd(ids.length)]!;
          const e = model.get(id)!;
          const amount = rnd(2) ? amountFor() : undefined;
          const who = amount === undefined || rnd(2) ? shuffle(order).slice(0, 1 + rnd(order.length)) : undefined;
          const res = await as(payer, 'PATCH', `/api/expenses/${id}`, { amountCentavos: amount, memberIds: who });
          expect(res.status).toBe(200);
          model.set(id, { amount: amount ?? e.amount, who: who ?? e.who, by: e.by });
        } else if (op === 4) {
          const id = ids[rnd(ids.length)]!;
          expect((await as(payer, 'DELETE', `/api/expenses/${id}`)).status).toBe(204);
          model.delete(id);
        } else if (op === 5) {
          const wanted = order[rnd(order.length)];
          const next = users.find((u) => u.id === wanted)!;
          expect((await as(payer, 'PATCH', `/api/rides/${ride}`, { payerId: next.id })).status).toBe(200);
          payer = next;
        } else {
          // Remove everyone who is free to go (sometimes), then add some people in a random order.
          const removable = order.filter((id) => !used.has(id));
          const drop = new Set(removable.filter(() => rnd(2)));
          const add = shuffle(users.map((u) => u.id).filter((id) => !order.includes(id))).slice(0, rnd(3));
          const kept = order.filter((id) => !drop.has(id));
          const res = await as(payer, 'PUT', `/api/rides/${ride}/members`, { memberIds: [...shuffle(kept), ...add] });
          expect(res.status).toBe(200);
          order = [...kept, ...add];
          expect(res.json.map((m: any) => m.userId)).toEqual(order);
        }

        const view = await detail(payer, ride);
        expect(view.members.map((m: any) => m.userId)).toEqual(order);
        expect(view.expenses.map((e: any) => e.id).sort()).toEqual([...model.keys()].sort());
        const totals = new Map<number, number>(order.map((id) => [id, 0]));
        for (const e of view.expenses) {
          const m = model.get(e.id)!;
          const expected = oracle(m.amount, order.filter((id) => m.who.includes(id)));
          expect(e.amountCentavos).toBe(m.amount);
          expect(e.shares).toEqual(expected);
          // The form's call: members in the server's order, filtered by what is ticked.
          const picked = view.members.filter((x: any) => m.who.includes(x.userId)).map((x: any) => x.userId);
          expect(splitAmount(m.amount, picked)).toEqual(expected);
          for (const s of expected) totals.set(s.userId, totals.get(s.userId)! + s.shareCentavos);
          checked += 1;
        }
        expect(view.members.map((m: any) => m.totalCentavos)).toEqual(order.map((id) => totals.get(id)));
      }
    }

    for (const user of users) {
      const list = (await as(user, 'GET', '/api/rides')).json;
      let mine = 0;
      for (const row of list.rides) {
        const view = await detail(user, row.id);
        expect(row.totalCentavos).toBe(view.expenses.reduce((n: number, e: any) => n + e.amountCentavos, 0));
        const me = view.members.find((m: any) => m.userId === user.id).totalCentavos;
        expect(row.myShareCentavos).toBe(me);
        mine += me;
      }
      expect(list.myTotalCentavos).toBe(mine);
    }
    expect(checked).toBeGreaterThan(300);
    expect(await brokenRows()).toEqual(CLEAN);
  }, 120_000);

  it('S5 amount text and peso text have no float drift', () => {
    const exact = (c: number) => {
      const s = String(c).padStart(3, '0');
      return `₱${s.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',')}.${s.slice(-2)}`;
    };
    const values = [0, 1, 2, 9, 10, 29, 57, 99, 100, 101, 1999, 99999, 100000, 170833, 99999999, 100000000];
    for (let c = 1; c <= 100_000_000; c += 9973) values.push(c);
    for (let c = 0; c < 100_000; c += 1) values.push(c);
    const wrong = values.filter((c) => peso(c) !== exact(c) || (c > 0 && parseAmount(peso(c).slice(1)) !== c) ||
      (c > 0 && parseAmount(exact(c).slice(1).replace(/,/g, '')) !== c));
    expect(wrong).toEqual([]);
    expect(['1', '1.', '1.5', '0.01', ' 12.30 ', '1,000,000.00', '1000000'].map(parseAmount)).toEqual(
      [100, 100, 150, 1, 1230, 100000000, 100000000],
    );
    const refused = ['', '0', '0.00', '.5', '1.005', '1e3', '-1', '+1', '1,00', '10,00.00', '1.000,50', '1000000.01', '₱5',
      '0x10', 'NaN', 'Infinity', '1 000'];
    expect(refused.filter((t) => parseAmount(t) !== null)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------

type Role = 'none' | 'outsider' | 'admin' | 'member' | 'author' | 'creator' | 'payer';
const ROLES: Role[] = ['none', 'outsider', 'admin', 'member', 'author', 'creator', 'payer'];
const IN_RIDE: Role[] = ['member', 'author', 'creator', 'payer'];
const MANAGERS: Role[] = ['creator', 'payer'];

interface Ctx {
  ride: number;
  own: number | null;
  others: number;
  extra: number;
  spare: number;
  members: number[];
  ids: Record<Role, number>;
}

interface Action {
  name: string;
  /** Roles (inside the ride) the table allows. */
  allowed: Role[];
  openStatus?: number;
  closedStatus?: number;
  run: (user: User | null, c: Ctx) => ReturnType<typeof as>;
  withExpenses?: boolean;
}

const ride = (c: Ctx) => `/api/rides/${c.ride}`;

const ACTIONS: Action[] = [
  { name: 'view', allowed: IN_RIDE, closedStatus: 200, run: (u, c) => as(u, 'GET', ride(c)) },
  { name: 'add', allowed: IN_RIDE, run: (u, c) => as(u, 'POST', `${ride(c)}/expenses`, expenseBody(c.members)) },
  { name: 'edit own', allowed: IN_RIDE, run: (u, c) => as(u, 'PATCH', `/api/expenses/${c.own ?? c.others}`, { amountCentavos: 7 }) },
  { name: 'delete own', allowed: IN_RIDE, openStatus: 204, run: (u, c) => as(u, 'DELETE', `/api/expenses/${c.own ?? c.others}`) },
  { name: 'edit others', allowed: ['payer'], run: (u, c) => as(u, 'PATCH', `/api/expenses/${c.others}`, { description: 'x' }) },
  { name: 'delete others', allowed: ['payer'], openStatus: 204, run: (u, c) => as(u, 'DELETE', `/api/expenses/${c.others}`) },
  { name: 'add member', allowed: MANAGERS, run: (u, c) => as(u, 'PUT', `${ride(c)}/members`, { memberIds: [...c.members, c.extra] }) },
  { name: 'remove member', allowed: MANAGERS, run: (u, c) => as(u, 'PUT', `${ride(c)}/members`, { memberIds: c.members.filter((i) => i !== c.spare) }) },
  { name: 'rename', allowed: MANAGERS, run: (u, c) => as(u, 'PATCH', ride(c), { name: 'New' }) },
  { name: 'change date', allowed: MANAGERS, run: (u, c) => as(u, 'PATCH', ride(c), { date: '2027-01-01' }) },
  { name: 'change payer', allowed: ['payer'], run: (u, c) => as(u, 'PATCH', ride(c), { payerId: c.ids.member }) },
  { name: 'close', allowed: MANAGERS, run: (u, c) => as(u, 'PATCH', ride(c), { status: 'closed' }) },
  { name: 'reopen', allowed: MANAGERS, closedStatus: 200, run: (u, c) => as(u, 'PATCH', ride(c), { status: 'open' }) },
  { name: 'reopen+rename', allowed: MANAGERS, run: (u, c) => as(u, 'PATCH', ride(c), { status: 'open', name: 'Z' }) },
  { name: 'delete ride (has expenses)', allowed: MANAGERS, openStatus: 409, run: (u, c) => as(u, 'DELETE', ride(c)) },
  { name: 'delete ride (empty)', allowed: MANAGERS, openStatus: 204, withExpenses: false, run: (u, c) => as(u, 'DELETE', ride(c)) },
];

type Res = { status: number; json: any };

describe('role table through HTTP', () => {
  for (const status of ['open', 'closed'] as const) {
    it(`P1-P9, P13 every action x every role, ${status} ride`, async () => {
      const users: Record<Role, User | null> = { none: null } as never;
      for (const role of ROLES.slice(1)) users[role] = await makeUser(role, role === 'admin');
      const extra = await makeUser('extra');
      const spare = await makeUser('spare');
      const u = users as Record<Role, User>;
      const ids = Object.fromEntries(ROLES.slice(1).map((r) => [r, u[r].id])) as Record<Role, number>;
      const got: string[] = [];
      const want: string[] = [];
      for (const action of ACTIONS) {
        for (const role of ROLES) {
          const id = await newRide(u.creator, u.payer, [ids.member, ids.author, spare.id]);
          const members = [ids.creator, ids.payer, ids.member, ids.author, spare.id];
          let own: number | null = null;
          let others = 0;
          if (action.withExpenses !== false) {
            const who = [ids.creator, ids.payer];
            others = (await addExpense(role === 'author' ? u.member : u.author, id, who)).id;
            if (role === 'author') own = (await addExpense(u.author, id, who)).id;
            else if (IN_RIDE.includes(role)) own = (await addExpense(u[role], id, who)).id;
            // A plain member who wrote nothing is the one the payer change promotes.
          }
          if (status === 'closed') expect((await as(u.payer, 'PATCH', `/api/rides/${id}`, { status: 'closed' })).status).toBe(200);
          const before = await snapshot();
          const res = await action.run(users[role], { ride: id, own, others, extra: extra.id, spare: spare.id, members, ids });

          let expected: number;
          if (role === 'none') expected = 401;
          else if (!IN_RIDE.includes(role)) expected = 404;
          else if (!action.allowed.includes(role)) expected = 403;
          else if (status === 'closed') expected = action.closedStatus ?? 409;
          else expected = action.openStatus ?? 200;
          const cell = `${action.name} | ${role}`;
          got.push(`${cell} -> ${res.status}`);
          want.push(`${cell} -> ${expected}`);
          if (res.status >= 400) expect(`${cell} ${await snapshot()}`).toBe(`${cell} ${before}`);
          if (res.status === 409 && status === 'closed') expect(res.json.error.code).toBe('ride_closed');
          if (res.status === 404) expect(res.json).toEqual((await as(users[role], 'GET', '/api/rides/999999')).json);
        }
      }
      expect(got).toEqual(want);
    }, 120_000);
  }

  it('P1 list shows own rides only; admin not in the ride sees nothing', async () => {
    const [admin, a, b] = (await makeUsers(3)) as [User, User, User];
    await newRide(a, a, []);
    for (const user of [admin, b]) {
      expect((await as(user, 'GET', '/api/rides')).json).toEqual({ rides: [], myTotalCentavos: 0 });
    }
  });

  it('P10 can and canEdit match what the server accepts', async () => {
    const [, creator, payer, member] = (await makeUsers(4)) as User[];
    const id = await newRide(creator!, payer!, [member!.id]);
    for (const user of [creator!, payer!, member!]) await addExpense(user, id, [payer!.id]);
    for (const status of ['open', 'closed']) {
      if (status === 'closed') await as(payer!, 'PATCH', `/api/rides/${id}`, { status });
      for (const user of [creator!, payer!, member!]) {
        const view = await detail(user, id);
        const manager = user !== member;
        expect(view.can).toEqual({ manage: manager, changePayer: user === payer && status === 'open' });
        for (const e of view.expenses) {
          const res = await as(user, 'PATCH', `/api/expenses/${e.id}`, {});
          expect([e.id, user.id, e.canEdit]).toEqual([e.id, user.id, res.status === 200]);
        }
      }
    }
  });

  it('P6, P11, P12 payer change, member removal, check order, IDOR, mass assignment', async () => {
    const [admin, creator, payer, member, zero, author, free] = (await makeUsers(7)) as User[];
    const id = await newRide(creator!, payer!, [member!.id, zero!.id, author!.id, free!.id]);
    const other = await newRide(member!, member!, []);
    const foreign = (await addExpense(member!, other, [member!.id])).id;

    // Mass assignment on every write.
    const made = await as(member!, 'POST', `/api/rides/${id}/expenses`, expenseBody([creator!.id, payer!.id, zero!.id], {
      amountCentavos: 2, createdBy: admin!.id, rideId: other, status: 'closed', position: 0, isAdmin: true,
      shares: [{ userId: member!.id, shareCentavos: 2 }],
    }));
    expect(made.json.createdBy).toBe(member!.id);
    expect(made.json.shares).toEqual(oracle(2, [creator!.id, payer!.id, zero!.id]));
    const patched = await as(payer!, 'PATCH', `/api/expenses/${made.json.id}`, {
      description: 'ok', createdBy: admin!.id, shares: [], rideId: other, clientId: 'zzz',
    });
    expect([patched.json.createdBy, patched.json.shares.length]).toEqual([member!.id, 3]);
    await addExpense(author!, id, [creator!.id]);
    const patchedRide = await as(creator!, 'PATCH', `/api/rides/${id}`, { name: 'n', createdBy: admin!.id, id: other });
    expect(patchedRide.json).toMatchObject({ id, createdBy: creator!.id, payerId: payer!.id, status: 'open' });
    const newOne = await as(admin!, 'POST', '/api/rides', {
      clientId: newClientId(),
      name: 'n', date: '2026-01-01', payerId: admin!.id, memberIds: [], createdBy: creator!.id, status: 'closed', id: 500,
    });
    expect(newOne.json).toMatchObject({ createdBy: admin!.id, status: 'open' });
    expect(newOne.json.id).not.toBe(500);

    const before = await snapshot();
    const all = [creator!, payer!, member!, zero!, author!, free!].map((u) => u.id);
    const without = (...users: User[]) => all.filter((x) => !users.some((u) => u.id === x));
    // zero holds a 0-centavo share; author only created an expense.
    for (const blocked of [zero!, author!]) {
      const res = await as(creator!, 'PUT', `/api/rides/${id}/members`, { memberIds: without(blocked) });
      expect([res.status, res.json.error.code]).toEqual([409, 'member_has_expenses']);
      expect(res.json.error.message).toBe("Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.");
    }
    const mixed = await as(creator!, 'PUT', `/api/rides/${id}/members`, { memberIds: [...without(free!, zero!), admin!.id] });
    expect(mixed.status).toBe(409);
    // Order of checks and ids from another ride.
    expect((await as(admin!, 'PATCH', `/api/rides/${id}`, { name: '' })).status).toBe(404);
    expect((await as(member!, 'PATCH', `/api/rides/${id}`, { name: '' })).status).toBe(403);
    expect((await as(null, 'PATCH', `/api/rides/${id}`, undefined, { raw: '{' })).status).toBe(401);
    expect((await as(creator!, 'PATCH', `/api/rides/${id}`, { payerId: creator!.id })).status).toBe(403);
    expect((await as(creator!, 'PATCH', `/api/rides/${id}`, { name: 'q', payerId: payer!.id })).status).toBe(403);
    expect((await as(payer!, 'PATCH', `/api/rides/${id}`, { payerId: admin!.id })).status).toBe(400);
    expect((await as(payer!, 'PATCH', `/api/expenses/${foreign}`, { description: 'no' })).status).toBe(404);
    expect((await as(payer!, 'DELETE', `/api/expenses/${foreign}`)).status).toBe(404);
    for (const bad of ['0', '-1', '1.5', '1e1', 'abc', '01', '9'.repeat(30), '1%20OR%201=1']) {
      expect([bad, (await as(payer!, 'GET', `/api/rides/${bad}`)).status]).toEqual([bad, 404]);
      expect([bad, (await as(payer!, 'DELETE', `/api/expenses/${bad}`)).status]).toEqual([bad, 404]);
    }
    expect(await snapshot()).toBe(before);

    // Creator and payer stay when left out; the free member goes.
    const kept = await as(creator!, 'PUT', `/api/rides/${id}/members`, {
      memberIds: without(creator!, payer!, free!),
    });
    expect(kept.json.map((m: any) => m.userId)).toEqual(without(free!));

    // The old payer loses payer rights at once.
    expect((await as(payer!, 'PATCH', `/api/rides/${id}`, { payerId: member!.id })).status).toBe(200);
    expect((await as(payer!, 'PATCH', `/api/rides/${id}`, { name: 'no' })).status).toBe(403);
    expect((await as(payer!, 'PATCH', `/api/rides/${id}`, { payerId: payer!.id })).status).toBe(403);
    const view = await detail(payer!, id);
    expect([view.can.manage, view.expenses.map((e: any) => e.canEdit)]).toEqual([false, [false, false]]);
    expect((await as(payer!, 'DELETE', `/api/expenses/${made.json.id}`)).status).toBe(403);
  });

  it('P14 parallel writes: nothing lost, nothing duplicated', async () => {
    const [, payer, creator, member, free] = (await makeUsers(5)) as User[];
    const tally: Record<string, number> = {};
    const note = (k: string) => (tally[k] = (tally[k] ?? 0) + 1);
    const exists = async (expenseId: number) =>
      (await env.DB.prepare('SELECT 1 FROM expenses WHERE id=?').bind(expenseId).first()) !== null;
    for (let i = 0; i < 15; i += 1) {
      // close vs add
      let id = await newRide(creator!, payer!, [member!.id]);
      let [w, x]: [Res, Res] = await Promise.all([
        addExpense(member!, id, [member!.id]),
        as(payer!, 'PATCH', `/api/rides/${id}`, { status: 'closed' }),
      ]);
      expect(x.status).toBe(200);
      expect([200, 409]).toContain(w.status);
      note(`close/add ${w.status}`);
      expect((await detail(payer!, id)).expenses.length).toBe(w.status === 200 ? 1 : 0);

      // removal vs add
      id = await newRide(creator!, payer!, [member!.id, free!.id]);
      [w, x] = await Promise.all([
        addExpense(payer!, id, [free!.id]),
        as(creator!, 'PUT', `/api/rides/${id}/members`, { memberIds: [member!.id] }),
      ]);
      note(`remove/add ${w.status}/${x.status}`);
      expect(['200/409', '400/200', '409/200']).toContain(`${w.status}/${x.status}`);

      // payer change vs the old payer editing someone's expense
      id = await newRide(creator!, payer!, [member!.id]);
      const target = (await addExpense(member!, id, [member!.id])).id;
      [w, x] = await Promise.all([
        as(payer!, 'DELETE', `/api/expenses/${target}`),
        as(payer!, 'PATCH', `/api/rides/${id}`, { payerId: creator!.id }),
      ]);
      note(`payer/delete ${w.status}/${x.status}`);
      expect(x.status).toBe(200);
      expect(await exists(target)).toBe(w.status !== 204);

      // ride delete vs add
      id = await newRide(creator!, payer!, [member!.id]);
      [w, x] = await Promise.all([addExpense(member!, id, [member!.id]), as(creator!, 'DELETE', `/api/rides/${id}`)]);
      note(`delride/add ${w.status}/${x.status}`);
      expect(['200/409', '404/204']).toContain(`${w.status}/${x.status}`);

      // same clientId in parallel, then after close
      id = await newRide(creator!, payer!, [member!.id]);
      const body = expenseBody([member!.id]);
      const many = await Promise.all(Array.from({ length: 5 }, () => as(member!, 'POST', `/api/rides/${id}/expenses`, body)));
      expect(many.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(new Set(many.map((r) => r.json.id)).size).toBe(1);
      await as(payer!, 'PATCH', `/api/rides/${id}`, { status: 'closed' });
      const again = await as(member!, 'POST', `/api/rides/${id}/expenses`, body);
      expect([again.status, again.json.id]).toEqual([200, many[0]!.json.id]);
      expect((await detail(member!, id)).expenses.length).toBe(1);
    }
    console.log('P14 outcomes', JSON.stringify(tally));
    expect(await brokenRows()).toEqual(CLEAN);
  }, 120_000);
});
