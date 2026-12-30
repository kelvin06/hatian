/**
 * Deterministic races: a competing change is made after the service has read and authorized, just
 * before its first write reaches D1. The guards inside the statements must catch it.
 */
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/worker/errors';
import { addExpense as add, deleteExpense, updateExpense } from '../src/worker/services/expenses';
import { createRide, deleteRide, setMembers, updateRide } from '../src/worker/services/rides';
import { addExpense, as, expenseBody, invariantBreaks, makeRide, makeUser, snapshot } from './ride-helpers';

interface Wrapped {
  sql: string;
  real: D1PreparedStatement;
}

const WRITE = /^\s*(INSERT|UPDATE|DELETE)/;

/** Makes `change` just before the first statement matching `pattern` reaches D1. */
function beforeFirst(pattern: RegExp, change: () => Promise<unknown>): D1Database {
  let pending = true;
  const run = async (sqls: string[]) => {
    if (!pending || !sqls.some((sql) => pattern.test(sql))) return;
    pending = false;
    await change();
  };
  const wrap = (sql: string, real: D1PreparedStatement): unknown => ({
    sql,
    real,
    bind: (...values: unknown[]) => wrap(sql, real.bind(...values)),
    first: async () => (await run([sql]), real.first()),
    all: async () => (await run([sql]), real.all()),
    run: async () => (await run([sql]), real.run()),
  });
  return {
    prepare: (sql: string) => wrap(sql, env.DB.prepare(sql)),
    batch: async (statements: Wrapped[]) => {
      await run(statements.map((s) => s.sql));
      return env.DB.batch(statements.map((s) => s.real));
    },
  } as unknown as D1Database;
}

const beforeFirstWrite = (change: () => Promise<unknown>) => beforeFirst(WRITE, change);

type Fixture = Awaited<ReturnType<typeof makeRide>>;
const sql = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const close = () => sql("UPDATE rides SET status = 'closed'");
const remove = (userId: number) => sql('DELETE FROM ride_members WHERE user_id = ?', userId);

async function fixture() {
  const f = await makeRide();
  const expense = await addExpense(f.author, f.rideId, [f.author.id]);
  return { ...f, expenseId: expense.id };
}

/** Every write, made by the payer unless noted. */
const WRITES: [string, (db: D1Database, f: Fixture & { expenseId: number }) => Promise<unknown>][] = [
  ['add expense', (db, f) => add(db, f.rideId, f.payer.id, expenseBody([f.payer.id]), null)],
  ['edit text', (db, f) => updateExpense(db, f.expenseId, f.payer.id, { description: 'z' }, null)],
  ['edit amount', (db, f) => updateExpense(db, f.expenseId, f.payer.id, { amountCentavos: 7 }, null)],
  ['delete expense', (db, f) => deleteExpense(db, f.expenseId, f.payer.id)],
  ['put members', (db, f) => setMembers(db, f.rideId, f.payer.id, { memberIds: [f.author.id, f.outsider.id] }, null)],
  ['rename', (db, f) => updateRide(db, f.rideId, f.payer.id, { name: 'z' }, null)],
  ['change payer', (db, f) => updateRide(db, f.rideId, f.payer.id, { payerId: f.member.id }, null)],
];

async function refused(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    throw error;
  }
  return 'ok';
}

describe.each(WRITES)('%s', (_name, write) => {
  it('writes nothing if the ride closes first', async () => {
    const f = await fixture();
    let after = '';
    const db = beforeFirstWrite(async () => (await close(), (after = await snapshot())));
    expect(await refused(write(db, f))).toBe('ride_closed');
    expect(await snapshot()).toBe(after);
  });

  it('writes nothing if the caller is removed first', async () => {
    const f = await fixture();
    let after = '';
    const db = beforeFirstWrite(async () => (await remove(f.payer.id), (after = await snapshot())));
    expect(await refused(write(db, f))).toBe('not_found');
    expect(await snapshot()).toBe(after);
  });
});

describe('other races', () => {
  it('refuses a payer who lost the role first', async () => {
    const f = await fixture();
    const lose = () => sql('UPDATE rides SET payer_id = ?', f.member.id);
    for (const [name, write] of WRITES.filter(([n]) => n !== 'add expense')) {
      await sql('UPDATE rides SET payer_id = ?', f.payer.id);
      expect(await refused(write(beforeFirstWrite(lose), f)), name).toBe('forbidden');
    }
  });

  it('refuses a share for a member removed first', async () => {
    const f = await fixture();
    const body = expenseBody([f.payer.id, f.member.id]);
    expect(await refused(add(beforeFirstWrite(() => remove(f.member.id)), f.rideId, f.payer.id, body, null))).toBe('validation');
    const patch = beforeFirstWrite(() => remove(f.creator.id));
    expect(await refused(updateExpense(patch, f.expenseId, f.payer.id, { memberIds: [f.creator.id] }, null))).toBe('validation');
    expect(await invariantBreaks()).toBe(0);
  });

  it('follows a member who was removed and added again', async () => {
    const f = await fixture();
    const move = () => sql('UPDATE ride_members SET position = 99 WHERE user_id = ?', f.payer.id);
    const body = expenseBody([f.payer.id, f.member.id], { amountCentavos: 1 });
    const saved = await add(beforeFirstWrite(move), f.rideId, f.payer.id, body, null);
    expect(saved.shares).toEqual([
      { userId: f.member.id, shareCentavos: 1 },
      { userId: f.payer.id, shareCentavos: 0 },
    ]);
  });

  it('refuses a removal when the member gets an expense first', async () => {
    const f = await fixture();
    const db = beforeFirstWrite(() => addExpense(f.payer, f.rideId, [f.member.id]));
    expect(await refused(setMembers(db, f.rideId, f.creator.id, { memberIds: [f.author.id] }, null))).toBe('member_has_expenses');
    expect(await invariantBreaks()).toBe(0);
  });

  it('keeps an expense added just before a ride delete', async () => {
    const f = await makeRide();
    const db = beforeFirstWrite(() => addExpense(f.member, f.rideId, [f.member.id]));
    expect(await refused(deleteRide(db, f.rideId, f.payer.id))).toBe('ride_has_expenses');
    expect((await as(f.payer, 'GET', `/api/rides/${f.rideId}`)).json.expenses).toHaveLength(1);
  });

  it('refuses a new payer who was removed first', async () => {
    const f = await fixture();
    const db = beforeFirstWrite(() => remove(f.member.id));
    expect(await refused(updateRide(db, f.rideId, f.payer.id, { payerId: f.member.id }, null))).toBe('validation');
  });

  it('keeps payer and creator as members and positions unique under parallel requests', async () => {
    const f = await makeRide();
    for (let i = 0; i < 4; i += 1) {
      const responses = await Promise.all([
        as(f.creator, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.member.id] }),
        as(f.creator, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.author.id, f.outsider.id] }),
        as(f.payer, 'PATCH', `/api/rides/${f.rideId}`, { payerId: i % 2 ? f.payer.id : f.member.id }),
      ]);
      expect(responses.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
      const { json } = await as(f.creator, 'GET', `/api/rides/${f.rideId}`);
      const ids = json.members.map((m: { userId: number }) => m.userId);
      expect(ids).toContain(json.ride.payerId);
      expect(ids).toContain(f.creator.id);
      await sql('UPDATE rides SET payer_id = ?', f.payer.id);
      await as(f.creator, 'PUT', `/api/rides/${f.rideId}/members`, { memberIds: [f.member.id] });
    }
  });
});

/** The ride changes between the access check and the member lookup: the answer is the real reason, not 400. */
describe('races before the member lookup', () => {
  const LOOKUP = /^SELECT user_id AS userId, position/;
  const PAYER_LOOKUP = /^SELECT 1 FROM ride_members WHERE/;
  const CHANGES: [string, string, (f: Fixture) => Promise<unknown>][] = [
    ['the ride is deleted', 'not_found', () => sql('DELETE FROM rides')],
    ['the caller is removed', 'not_found', (f) => remove(f.payer.id)],
    ['the ride closes and the member leaves', 'ride_closed', async (f) => (await close(), remove(f.member.id))],
  ];

  describe.each(CHANGES)('when %s', (_name, code, change) => {
    it.each<[string, RegExp, (db: D1Database, f: Fixture & { expenseId: number }) => Promise<unknown>]>([
      ['add expense', LOOKUP, (db, f) => add(db, f.rideId, f.payer.id, expenseBody([f.payer.id, f.member.id]), null)],
      ['edit split', LOOKUP, (db, f) => updateExpense(db, f.expenseId, f.payer.id, { memberIds: [f.payer.id, f.member.id] }, null)],
      ['change payer', PAYER_LOOKUP, (db, f) => updateRide(db, f.rideId, f.payer.id, { payerId: f.member.id }, null)],
    ])('%s answers with that reason', async (_write, pattern, write) => {
      const f = await fixture();
      let after = '';
      const db = beforeFirst(pattern, async () => (await change(f), (after = await snapshot())));
      expect(await refused(write(db, f))).toBe(code);
      expect(await snapshot()).toBe(after);
    });
  });

  it('edit split answers not found if the expense is deleted and a chosen member leaves', async () => {
    const f = await fixture();
    const db = beforeFirst(LOOKUP, async () => (await sql('DELETE FROM expenses'), remove(f.member.id)));
    const edit = updateExpense(db, f.expenseId, f.payer.id, { memberIds: [f.member.id] }, null);
    expect(await refused(edit)).toBe('not_found');
  });
});

describe('create ride: the same key arrives between the lookup and the insert', () => {
  it('returns the ride of the request that got there first and adds no rows', async () => {
    const [a, b] = [await makeUser('aaa'), await makeUser('bbb')];
    const body = { clientId: 'same', name: 'First', date: '2026-01-01', payerId: a.id, memberIds: [] };
    let first: unknown;
    let after = '';
    const db = beforeFirstWrite(async () => {
      first = await createRide(env.DB, a.id, body);
      after = await snapshot();
    });
    // Different members on purpose: none of them may reach the first ride.
    const second = await createRide(db, a.id, { ...body, name: 'Second', memberIds: [b.id] });
    expect(second).toEqual(first);
    expect(await snapshot()).toBe(after);
  });
});
