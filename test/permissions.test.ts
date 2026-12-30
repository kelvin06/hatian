import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  authorize,
  checkRide,
  loadExpenseAccess,
  loadRideAccess,
  type RideAccess,
  type RideAction,
} from '../src/worker/permissions';
import { registerMember, setupAdmin } from './helpers';

// Users: 1 member, 2 creator (not payer), 3 payer, 4 creator who is also payer, 9 outsider.
const split = { createdBy: 2, payerId: 3 };
const same = { createdBy: 4, payerId: 4 };
const ROLES = {
  member: { id: 1, ...split, isMember: true },
  creator: { id: 2, ...split, isMember: true },
  payer: { id: 3, ...split, isMember: true },
  creatorPayer: { id: 4, ...same, isMember: true },
  outsider: { id: 9, ...split, isMember: false },
};
type Role = keyof typeof ROLES;
const ALL: Role[] = ['member', 'creator', 'payer', 'creatorPayer'];
const MANAGERS: Role[] = ['creator', 'payer', 'creatorPayer'];
const PAYERS: Role[] = ['payer', 'creatorPayer'];

/** `others` is an expense created by someone who is none of the roles. */
const TABLE: [string, (userId: number) => RideAction, Role[]][] = [
  ['view', () => ({ type: 'view' }), ALL],
  ['add expense', () => ({ type: 'addExpense' }), ALL],
  ['edit own expense', (id) => ({ type: 'editExpense', expenseCreatedBy: id }), ALL],
  ['delete own expense', (id) => ({ type: 'deleteExpense', expenseCreatedBy: id }), ALL],
  ["edit others' expense", () => ({ type: 'editExpense', expenseCreatedBy: 100 }), PAYERS],
  ["delete others' expense", () => ({ type: 'deleteExpense', expenseCreatedBy: 100 }), PAYERS],
  ['manage members', () => ({ type: 'manageMembers' }), MANAGERS],
  ['rename or change date', () => ({ type: 'editDetails' }), MANAGERS],
  ['change payer', () => ({ type: 'changePayer' }), PAYERS],
  ['close', () => ({ type: 'close' }), MANAGERS],
  ['reopen', () => ({ type: 'reopen' }), MANAGERS],
  ['delete empty ride', () => ({ type: 'deleteRide', hasExpenses: false }), MANAGERS],
];

const outcome = (role: Role, status: RideAccess['status'], action: (id: number) => RideAction) => {
  const { id, ...ride } = ROLES[role];
  return checkRide(id, { status, ...ride }, action(id))?.code ?? 'ok';
};

describe.each(TABLE)('%s', (name, action, allowed) => {
  it.each(Object.keys(ROLES) as Role[])('open and closed ride, as %s', (role) => {
    const base = role === 'outsider' ? 'not_found' : allowed.includes(role) ? 'ok' : 'forbidden';
    expect(outcome(role, 'open', action)).toBe(base);
    const closed = base === 'ok' && name !== 'view' && name !== 'reopen' ? 'ride_closed' : base;
    expect(outcome(role, 'closed', action)).toBe(closed);
  });
});

describe('delete ride with expenses', () => {
  const action = (): RideAction => ({ type: 'deleteRide', hasExpenses: true });

  it('is 409 for a manager and keeps the check order', () => {
    expect(outcome('payer', 'open', action)).toBe('ride_has_expenses');
    expect(outcome('member', 'open', action)).toBe('forbidden');
    expect(outcome('outsider', 'closed', action)).toBe('not_found');
    expect(outcome('creator', 'closed', action)).toBe('ride_closed');
  });
});

describe('errors', () => {
  it('uses the contract statuses', () => {
    const ride: RideAccess = { status: 'closed', ...split, isMember: true };
    expect(checkRide(3, null, { type: 'view' })?.status).toBe(404);
    expect(checkRide(1, ride, { type: 'close' })?.status).toBe(403);
    expect(checkRide(3, ride, { type: 'close' })?.status).toBe(409);
    expect(() => authorize(3, ride, { type: 'addExpense' })).toThrow('Closed na ang ride na ito.');
    expect(() => authorize(3, ride, { type: 'view' })).not.toThrow();
  });
});

describe('access loaded from D1', () => {
  async function seed() {
    const admin = await setupAdmin();
    const creator = await registerMember(admin.cookie, 'creator');
    const payer = await registerMember(admin.cookie, 'payer');
    const member = await registerMember(admin.cookie, 'member');
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO rides (id, name, ride_date, created_by, payer_id, created_at) VALUES (1, 'Ride', '2026-01-01', ?, ?, 'now')",
      ).bind(creator.id, payer.id),
      ...[creator.id, payer.id, member.id].map((id, position) =>
        env.DB.prepare('INSERT INTO ride_members VALUES (1, ?, ?)').bind(id, position),
      ),
      env.DB.prepare(
        `INSERT INTO expenses (id, ride_id, category, amount_centavos, created_by, client_id, created_at, updated_at)
         VALUES (7, 1, 'food', 100, ?, 'c1', 'now', 'now')`,
      ).bind(member.id),
    ]);
    return { admin: admin.id, creator: creator.id, payer: payer.id, member: member.id };
  }

  it('reads status, roles and membership; an admin outside the ride gets 404', async () => {
    const ids = await seed();
    expect(await loadRideAccess(env.DB, 1, ids.member)).toEqual({
      status: 'open',
      createdBy: ids.creator,
      payerId: ids.payer,
      isMember: true,
    });
    const outsider = await loadRideAccess(env.DB, 1, ids.admin);
    expect(checkRide(ids.admin, outsider, { type: 'view' })?.status).toBe(404);
    expect(await loadRideAccess(env.DB, 999, ids.member)).toBeNull();
    expect(await loadExpenseAccess(env.DB, 999, ids.member)).toBeNull();
    expect(await loadExpenseAccess(env.DB, 7, ids.admin)).toMatchObject({
      rideId: 1,
      expenseCreatedBy: ids.member,
      ride: { isMember: false },
    });
  });

  it('reflects a payer change, a removed member and a close at once', async () => {
    const ids = await seed();
    const check = async (userId: number, action: RideAction) =>
      checkRide(userId, await loadRideAccess(env.DB, 1, userId), action)?.code ?? 'ok';
    const editOthers: RideAction = { type: 'editExpense', expenseCreatedBy: ids.member };

    expect(await check(ids.payer, editOthers)).toBe('ok');
    await env.DB.prepare('UPDATE rides SET payer_id = ?').bind(ids.creator).run();
    expect(await check(ids.payer, editOthers)).toBe('forbidden');
    expect(await check(ids.creator, editOthers)).toBe('ok');

    await env.DB.prepare('DELETE FROM ride_members WHERE user_id = ?').bind(ids.member).run();
    expect(await check(ids.member, { type: 'view' })).toBe('not_found');

    await env.DB.prepare("UPDATE rides SET status = 'closed'").run();
    expect(await check(ids.creator, editOthers)).toBe('ride_closed');
  });
});
