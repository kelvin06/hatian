/** Independent QA checks for step 5, written from the spec. */
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { addExpense, as, expenseBody, invariantBreaks, makeRide, newClientId, snapshot, type User } from './ride-helpers';

const sql = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();

async function fixture() {
  const f = await makeRide();
  const expense = await addExpense(f.author, f.rideId, [f.author.id]);
  return { ...f, expenseId: expense.id };
}
type F = Awaited<ReturnType<typeof fixture>>;

const writes = (f: F): [string, string, string, unknown][] => [
  ['rename', 'PATCH', `/api/rides/${f.rideId}`, { name: 'n' }],
  ['payer', 'PATCH', `/api/rides/${f.rideId}`, { payerId: f.member.id }],
  ['close', 'PATCH', `/api/rides/${f.rideId}`, { status: 'closed' }],
  ['members', 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.member.id, f.author.id] }],
  ['delRide', 'DELETE', `/api/rides/${f.rideId}`, undefined],
  ['add', 'POST', `/api/rides/${f.rideId}/expenses`, expenseBody([f.member.id])],
  ['edit', 'PATCH', `/api/expenses/${f.expenseId}`, { amountCentavos: 5 }],
  ['delExp', 'DELETE', `/api/expenses/${f.expenseId}`, undefined],
];

describe('permission matrix', () => {
  const expected: Record<string, Record<string, number>> = {
    //        rename payer close members delRide add edit delExp
    outsider: { rename: 404, payer: 404, close: 404, members: 404, delRide: 404, add: 404, edit: 404, delExp: 404 },
    admin: { rename: 404, payer: 404, close: 404, members: 404, delRide: 404, add: 404, edit: 404, delExp: 404 },
    member: { rename: 403, payer: 403, close: 403, members: 403, delRide: 403, add: 200, edit: 403, delExp: 403 },
    author: { rename: 403, payer: 403, close: 403, members: 403, delRide: 403, add: 200, edit: 200, delExp: 204 },
    creator: { rename: 200, payer: 403, close: 200, members: 200, delRide: 409, add: 200, edit: 403, delExp: 403 },
    payer: { rename: 200, payer: 200, close: 200, members: 200, delRide: 409, add: 200, edit: 200, delExp: 204 },
  };

  it.each(Object.keys(expected))('%s on an open ride', async (role) => {
    const f = await fixture();
    for (const [name, method, path, body] of writes(f)) {
      await sql("UPDATE rides SET status = 'open', payer_id = ?", f.payer.id);
      const before = await snapshot();
      const status = (await as(f[role as 'payer'], method, path, body)).status;
      expect(status, `${role} ${name}`).toBe(expected[role]![name]);
      if (status >= 400) expect(await snapshot(), `${role} ${name} unchanged`).toBe(before);
    }
  });

  it('refuses in the order 401, 404, 403, 409, 400', async () => {
    const f = await fixture();
    await sql("UPDATE rides SET status = 'closed'");
    const before = await snapshot();
    for (const [name, method, path] of writes(f)) {
      const bad = method === 'DELETE' ? {} : { raw: '{broken' };
      expect((await as(null, method, path, undefined, bad)).status, name).toBe(401);
      expect((await as(f.outsider, method, path, undefined, bad)).status, name).toBe(404);
      const payer = await as(f.payer, method, path, undefined, bad);
      expect(payer.status, name).toBe(409);
      expect(payer.json.error.code, name).toBe('ride_closed');
    }
    const ride = `/api/rides/${f.rideId}`;
    expect((await as(f.member, 'PATCH', ride, { name: '' })).status).toBe(403);
    expect((await as(f.creator, 'PATCH', ride, { payerId: f.creator.id, status: 'open' })).status).toBe(403);
    expect((await as(f.payer, 'PATCH', ride, { status: 'open', name: 'x' })).status).toBe(409);
    expect((await as(f.payer, 'PATCH', ride, { status: 'closed' })).status).toBe(409);
    expect(await snapshot()).toBe(before);
  });

  it('does not reach an expense through membership of another ride', async () => {
    const f = await fixture();
    const other = await as(f.outsider, 'POST', '/api/rides', { clientId: newClientId(), name: 'o', date: '2026-01-01', payerId: f.outsider.id, memberIds: [] });
    const before = await snapshot();
    const body = { amountCentavos: 1, rideId: other.json.id, ride_id: other.json.id };
    expect((await as(f.outsider, 'PATCH', `/api/expenses/${f.expenseId}`, body)).status).toBe(404);
    expect((await as(f.outsider, 'DELETE', `/api/expenses/${f.expenseId}`)).status).toBe(404);
    expect(await snapshot()).toBe(before);
  });

  it('ignores injected fields on ride and expense changes', async () => {
    const f = await fixture();
    await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { name: 'n', createdBy: f.payer.id, created_by: f.payer.id, id: 999 });
    await as(f.author, 'PATCH', `/api/expenses/${f.expenseId}`, { description: 'd', createdBy: f.member.id, rideId: 999, shares: [], clientId: 'z' });
    const { json } = await as(f.payer, 'GET', `/api/rides/${f.rideId}`);
    expect(json.ride).toMatchObject({ id: f.rideId, createdBy: f.creator.id });
    expect(json.expenses[0]).toMatchObject({ createdBy: f.author.id, shares: [{ userId: f.author.id, shareCentavos: 1000 }] });
  });
});

describe('input abuse', () => {
  const bodies = ['null', '[]', '"x"', '{', '', JSON.stringify({ memberIds: 'x'.repeat(20000) })];

  it('never answers 500', async () => {
    const f = await fixture();
    const before = await snapshot();
    for (const [name, method, path] of writes(f).filter(([, m]) => m !== 'DELETE')) {
      for (const raw of bodies) {
        const response = await as(f.payer, method, path, undefined, { raw });
        expect([200, 400], `${name} ${raw.slice(0, 8)}`).toContain(response.status);
        if (response.status === 200) expect(method, raw).toBe('PATCH');
      }
    }
    expect(JSON.parse(await snapshot())[2]).toEqual(JSON.parse(before)[2]);
  });

  it('rejects wrong types and odd ids', async () => {
    const f = await fixture();
    const before = await snapshot();
    const add = `/api/rides/${f.rideId}/expenses`;
    for (const extra of [
      { amountCentavos: 1.5 }, { amountCentavos: '100' }, { amountCentavos: -1 }, { amountCentavos: 1e300 },
      { memberIds: [String(f.member.id)] }, { memberIds: [999999] }, { memberIds: [f.outsider.id] },
      { memberIds: [1.5] }, { memberIds: null }, { clientId: 5 }, { clientId: 'x'.repeat(101) },
      { category: 'Food' }, { description: 'x'.repeat(81) },
    ]) {
      const response = await as(f.payer, 'POST', add, expenseBody([f.member.id], extra));
      expect(response.status, JSON.stringify(extra)).toBe(400);
    }
    for (const id of ['0', '-1', '01', '1.0', '1e3', 'abc', '9007199254740993', '1%20', "1'--"]) {
      expect((await as(f.payer, 'GET', `/api/rides/${id}`)).status, id).toBe(404);
      expect((await as(f.payer, 'DELETE', `/api/expenses/${id}`)).status, id).toBe(404);
    }
    expect(await snapshot()).toBe(before);
  });
});

describe('split through the API', () => {
  async function fifty() {
    const f = await makeRide();
    const extra: number[] = [];
    for (let i = 0; i < 46; i += 1) {
      const row = await env.DB.prepare(
        `INSERT INTO users (username, display_name, password_hash, password_salt, password_iterations, created_at)
         VALUES (?, 'n', 'x', 'x', 1, 'x') RETURNING id`,
      ).bind(`bulk${i}`).first<{ id: number }>();
      extra.push(row!.id);
    }
    const ids = [f.creator.id, f.payer.id, f.member.id, f.author.id, ...extra];
    expect((await as(f.payer, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: ids })).status).toBe(200);
    return { ...f, ids };
  }

  it('matches the boundary amounts with 50 members, sent in reverse order', async () => {
    const f = await fifty();
    const reversed = [...f.ids].reverse();
    for (const [amount, first, firstCount, rest] of [
      [99999999, 2000000, 49, 1999999],
      [1, 1, 1, 0],
      [100000000, 2000000, 50, 2000000],
    ] as const) {
      const saved = await addExpense(f.member, f.rideId, reversed, { amountCentavos: amount });
      expect(saved.json.shares.map((s: { userId: number }) => s.userId)).toEqual(f.ids);
      expect(saved.json.shares.map((s: { shareCentavos: number }) => s.shareCentavos)).toEqual(
        f.ids.map((_, i) => (i < firstCount ? first : rest)),
      );
    }
    const three = await addExpense(f.member, f.rideId, f.ids.slice(0, 3), { amountCentavos: 100000000 });
    expect(three.json.shares.map((s: { shareCentavos: number }) => s.shareCentavos)).toEqual([33333334, 33333333, 33333333]);
    expect(await invariantBreaks()).toBe(0);
  });

  it('keeps stored position order after a payer change and a remove then add', async () => {
    const f = await makeRide();
    const ride = `/api/rides/${f.rideId}`;
    await as(f.payer, 'PATCH', ride, { payerId: f.member.id });
    await as(f.member, 'PUT', `${ride}/members`, { memberIds: [f.author.id] });
    await as(f.member, 'PUT', `${ride}/members`, { memberIds: [f.outsider.id, f.payer.id, f.author.id] });
    const saved = await addExpense(f.member, f.rideId, [f.payer.id, f.member.id, f.creator.id], { amountCentavos: 2 });
    expect(saved.json.shares).toEqual([
      { userId: f.creator.id, shareCentavos: 1 },
      { userId: f.member.id, shareCentavos: 1 },
      { userId: f.payer.id, shareCentavos: 0 },
    ]);
  });
});

describe('parallel requests', () => {
  it('never loses a success, never answers 500, and keeps every invariant', async () => {
    const f = await fixture();
    const users: User[] = [f.creator, f.payer, f.member, f.author];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = () => users.filter(() => random(2)).map((u) => u.id);
    const ride = `/api/rides/${f.rideId}`;
    const seen = new Set<string>();

    for (let round = 0; round < 40; round += 1) {
      const expenses = (await as(f.creator, 'GET', ride)).json?.expenses ?? [];
      const some = () => (expenses.length ? expenses[random(expenses.length)].id : f.expenseId);
      const ops = Array.from({ length: 6 }, () => {
        const user = users[random(4)]!;
        const id = some();
        const kind = random(8);
        const request =
          kind === 0 ? as(user, 'POST', `${ride}/expenses`, expenseBody([user.id, ...pick()], { amountCentavos: 1 + random(10000) }))
          : kind === 1 ? as(user, 'PATCH', `/api/expenses/${id}`, { amountCentavos: 1 + random(10000) })
          : kind === 2 ? as(user, 'PATCH', `/api/expenses/${id}`, { memberIds: [user.id, ...pick()] })
          : kind === 3 ? as(user, 'DELETE', `/api/expenses/${id}`)
          : kind === 4 ? as(user, 'PUT', `${ride}/members`, { memberIds: pick() })
          : kind === 5 ? as(user, 'PATCH', ride, { payerId: users[random(4)]!.id })
          : kind === 6 ? as(user, 'PATCH', ride, { status: random(3) ? 'open' : 'closed' })
          : as(user, 'PATCH', `/api/expenses/${id}`, { description: 'r' });
        return request.then((r) => ({ kind, r }));
      });
      for (const { kind, r } of await Promise.all(ops)) {
        expect(r.status, JSON.stringify(r.json)).toBeLessThan(500);
        seen.add(`${kind}:${r.status}`);
        if (r.status === 200 && (kind === 0 || kind === 1)) {
          const shares = r.json.shares as { shareCentavos: number }[];
          expect(shares.reduce((a, s) => a + s.shareCentavos, 0)).toBe(r.json.amountCentavos);
        }
      }
      expect(await invariantBreaks(), `round ${round}`).toBe(0);
      const state = (await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM rides r WHERE
           NOT EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = r.id AND m.user_id = r.payer_id)
           OR NOT EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = r.id AND m.user_id = r.created_by)`,
      ).first<{ n: number }>())!;
      expect(state.n).toBe(0);
    }
    expect(seen.size).toBeGreaterThan(8);
  });

  it('keeps both changes of parallel amount and member edits, or reports the loser', async () => {
    const f = await fixture();
    for (let i = 0; i < 10; i += 1) {
      const amount = 2000 + i;
      const members = i % 2 ? [f.author.id, f.payer.id] : [f.author.id];
      const [a, b] = await Promise.all([
        as(f.payer, 'PATCH', `/api/expenses/${f.expenseId}`, { amountCentavos: amount }),
        as(f.author, 'PATCH', `/api/expenses/${f.expenseId}`, { memberIds: members }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const saved = (await as(f.payer, 'GET', `/api/rides/${f.rideId}`)).json.expenses[0];
      expect(saved.amountCentavos).toBe(amount);
      expect(saved.shares).toHaveLength(members.length);
      expect(await invariantBreaks()).toBe(0);
    }
  });
});
