import { describe, expect, it } from 'vitest';
import { count } from './helpers';
import { addExpense, as, expenseBody, invariantBreaks, makeRide, newClientId, makeUser, snapshot, type User } from './ride-helpers';

const shares = (json: { shares: { userId: number; shareCentavos: number }[] }) => json.shares.map((s) => s.shareCentavos);

describe('worked examples through the API', () => {
  it('reproduces every share and total', async () => {
    const [a, b, c, d] = [await makeUser('aaa'), await makeUser('bbb'), await makeUser('ccc'), await makeUser('ddd')];
    const rideId = (await as(a, 'POST', '/api/rides', { clientId: newClientId(), name: 'Ex', date: '2026-01-01', payerId: a.id, memberIds: [b.id, c.id, d.id] })).json.id;
    // Request order is reversed on purpose: the centavo follows the join position.
    const add = async (amountCentavos: number, users: User[]) =>
      shares((await addExpense(a, rideId, users.map((u) => u.id).reverse(), { amountCentavos })).json);
    expect(await add(400000, [a, b, c, d])).toEqual([100000, 100000, 100000, 100000]);
    expect(await add(150000, [a, b, c, d])).toEqual([37500, 37500, 37500, 37500]);
    expect(await add(100000, [a, b, c])).toEqual([33334, 33333, 33333]);
    const { json } = await as(a, 'GET', `/api/rides/${rideId}`);
    expect(json.members.map((m: { totalCentavos: number }) => m.totalCentavos)).toEqual([170834, 170833, 170833, 137500]);
    expect((await as(a, 'GET', '/api/rides')).json.rides[0].totalCentavos).toBe(650000);
    expect(await add(90000, [b, c])).toEqual([45000, 45000]);
    expect(await add(2, [a, b, c])).toEqual([1, 1, 0]);
    expect(await invariantBreaks()).toBe(0);
  });
});

describe('add', () => {
  it('validates and writes nothing on 400', async () => {
    const f = await makeRide();
    const ids = [f.payer.id];
    const amount = 'Mag-enter ng amount mula ₱0.01 hanggang ₱1,000,000.00.';
    const cases: [Record<string, unknown>, string, string?][] = [
      [{ amountCentavos: 0 }, 'amountCentavos', amount],
      [{ amountCentavos: -1 }, 'amountCentavos', amount],
      [{ amountCentavos: 100000001 }, 'amountCentavos', amount],
      [{ amountCentavos: 10.5 }, 'amountCentavos', amount],
      [{ amountCentavos: '100' }, 'amountCentavos', amount],
      [{ description: 'd'.repeat(81) }, 'description'],
      [{ description: 5 }, 'description'],
      [{ category: 'beer' }, 'category'],
      [{ memberIds: [] }, 'memberIds', 'Pumili ng kahit isang member.'],
      [{ memberIds: [f.outsider.id] }, 'memberIds'],
      [{ memberIds: [f.payer.id, 999] }, 'memberIds'],
      [{ clientId: '' }, 'clientId'],
      [{ clientId: 'c'.repeat(101) }, 'clientId'],
      [{ clientId: undefined }, 'clientId'],
    ];
    for (const [change, field, message] of cases) {
      const response = await as(f.member, 'POST', `/api/rides/${f.rideId}/expenses`, expenseBody(ids, change));
      expect(response.status, JSON.stringify(change)).toBe(400);
      expect(response.json.error.fields[field]).toBeDefined();
      if (message) expect(response.json.error.fields[field]).toBe(message);
    }
    expect(await count('expenses')).toBe(0);
    expect(await count('expense_shares')).toBe(0);
  });

  it('accepts the limits, an unticked payer, no description and repeated ids', async () => {
    const f = await makeRide();
    expect(shares((await addExpense(f.member, f.rideId, [f.member.id], { amountCentavos: 1 })).json)).toEqual([1]);
    expect((await addExpense(f.member, f.rideId, [f.member.id], { amountCentavos: 100000000, description: 'd'.repeat(80) })).status).toBe(200);
    const bare = await addExpense(f.creator, f.rideId, [f.member.id, f.member.id, f.author.id], { description: undefined });
    expect(bare.json.description).toBe('');
    expect(shares(bare.json)).toEqual([500, 500]);
    expect(await invariantBreaks()).toBe(0);
  });

  it('ignores injected fields', async () => {
    const f = await makeRide();
    const response = await addExpense(f.member, f.rideId, [f.member.id], {
      rideId: 999,
      createdBy: f.payer.id,
      shares: [{ userId: f.payer.id, shareCentavos: 5 }],
    });
    expect(response.json.createdBy).toBe(f.member.id);
    expect(response.json.shares).toEqual([{ userId: f.member.id, shareCentavos: 1000 }]);
    const ride = await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { createdBy: f.payer.id, position: 9, name: 'N' });
    expect(ride.json.createdBy).toBe(f.creator.id);
  });
});

describe('repeat clientId', () => {
  it('returns the first expense unchanged, also after close', async () => {
    const f = await makeRide();
    const path = `/api/rides/${f.rideId}/expenses`;
    const first = await as(f.member, 'POST', path, expenseBody([f.member.id], { clientId: 'same' }));
    const again = await as(f.member, 'POST', path, expenseBody([f.payer.id], { clientId: 'same', amountCentavos: 5 }));
    expect(again.status).toBe(200);
    expect(again.json).toEqual(first.json);
    await as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { status: 'closed' });
    const late = await as(f.member, 'POST', path, { clientId: 'same' });
    expect(late.json).toEqual({ ...first.json, canEdit: false });
    expect((await as(f.outsider, 'POST', path, { clientId: 'same' })).status).toBe(404);
    expect(await count('expenses')).toBe(1);
    expect(await count('expense_shares')).toBe(1);
  });

  it('is scoped to ride and user, and is 404 once removed from the ride', async () => {
    const f = await makeRide();
    const body = expenseBody([f.payer.id], { clientId: 'k' });
    const one = await as(f.member, 'POST', `/api/rides/${f.rideId}/expenses`, body);
    const two = await as(f.author, 'POST', `/api/rides/${f.rideId}/expenses`, body);
    const other = (await as(f.member, 'POST', '/api/rides', { clientId: newClientId(), name: 'o', date: '2026-01-01', payerId: f.payer.id, memberIds: [] })).json.id;
    const three = await as(f.member, 'POST', `/api/rides/${other}/expenses`, body);
    expect(new Set([one.json.id, two.json.id, three.json.id]).size).toBe(3);
    await as(f.payer, 'DELETE', `/api/expenses/${two.json.id}`);
    await as(f.creator, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.member.id] });
    expect((await as(f.author, 'POST', `/api/rides/${f.rideId}/expenses`, body)).status).toBe(404);
  });

  it('creates one expense from parallel repeats', async () => {
    const f = await makeRide();
    const body = expenseBody([f.payer.id, f.member.id], { clientId: 'p' });
    const responses = await Promise.all(Array.from({ length: 5 }, () => as(f.member, 'POST', `/api/rides/${f.rideId}/expenses`, body)));
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(responses.map((r) => r.json.id)).size).toBe(1);
    expect(await count('expenses')).toBe(1);
    expect(await count('expense_shares')).toBe(2);
  });
});

describe('edit and delete', () => {
  it('lets the author and payer only', async () => {
    const f = await makeRide();
    const expense = await addExpense(f.author, f.rideId, [f.author.id, f.member.id]);
    const path = `/api/expenses/${expense.id}`;
    const before = await snapshot();
    for (const user of [f.member, f.creator]) {
      expect((await as(user, 'PATCH', path, { amountCentavos: 5 })).status).toBe(403);
      expect((await as(user, 'PATCH', path, undefined, { raw: 'x' })).status).toBe(403);
      expect((await as(user, 'DELETE', path)).status).toBe(403);
    }
    expect(await snapshot()).toBe(before);
    expect((await as(f.payer, 'PATCH', path, { description: 'By payer' })).json.createdBy).toBe(f.author.id);
    expect((await as(f.author, 'DELETE', path)).status).toBe(204);
    expect((await as(f.author, 'DELETE', path)).status).toBe(404);
    expect(await count('expense_shares')).toBe(0);
    const second = await addExpense(f.author, f.rideId, [f.author.id]);
    expect((await as(f.payer, 'DELETE', `/api/expenses/${second.id}`)).status).toBe(204);
  });

  it('changes each field alone or together and keeps the rest', async () => {
    const f = await makeRide();
    const expense = await addExpense(f.author, f.rideId, [f.author.id, f.member.id], { clientId: 'keep' });
    const patch = async (body: unknown) => (await as(f.author, 'PATCH', `/api/expenses/${expense.id}`, body)).json;
    expect(await patch({})).toEqual(expense.json);
    expect(await patch({ category: 'liquor' })).toEqual({ ...expense.json, category: 'liquor' });
    expect((await patch({ description: ' Beer ' })).description).toBe('Beer');
    expect(shares(await patch({ amountCentavos: 1001 }))).toEqual([501, 500]);
    expect(shares(await patch({ memberIds: [f.author.id, f.payer.id, f.creator.id] }))).toEqual([334, 334, 333]);
    const all = await patch({ category: 'other', description: '', amountCentavos: 9, memberIds: [f.payer.id] });
    expect(all).toMatchObject({ category: 'other', description: '', amountCentavos: 9, shares: [{ userId: f.payer.id, shareCentavos: 9 }], createdBy: f.author.id });
    for (const body of [{ amountCentavos: 0 }, { memberIds: [] }, { memberIds: [999] }, { category: null }, { description: null }]) {
      expect((await as(f.author, 'PATCH', `/api/expenses/${expense.id}`, body)).status).toBe(400);
    }
    const repeat = await as(f.author, 'POST', `/api/rides/${f.rideId}/expenses`, { clientId: 'keep' });
    expect(repeat.json).toEqual(all);
    expect(await invariantBreaks()).toBe(0);
  });

  it('keeps shares matching when amount and members are patched in parallel', async () => {
    const f = await makeRide();
    const expense = await addExpense(f.author, f.rideId, [f.author.id]);
    for (let i = 0; i < 5; i += 1) {
      const amount = 2000 + i;
      const members = i % 2 ? [f.payer.id, f.member.id, f.creator.id] : [f.author.id, f.member.id];
      const results = await Promise.all([
        as(f.author, 'PATCH', `/api/expenses/${expense.id}`, { amountCentavos: amount }),
        as(f.payer, 'PATCH', `/api/expenses/${expense.id}`, { memberIds: members }),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const stored = (await as(f.payer, 'GET', `/api/rides/${f.rideId}`)).json.expenses[0];
      expect(stored.amountCentavos).toBe(amount);
      expect(stored.shares).toHaveLength(members.length);
      expect(await invariantBreaks()).toBe(0);
    }
  });
});
