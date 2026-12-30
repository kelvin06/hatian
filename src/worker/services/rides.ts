import { type ApiError, errors } from '../errors';
import { authorize, checkRide, loadRideAccess, type RideAccess, type RideAction } from '../permissions';
import { retryGuarded } from '../retry';
import {
  type Body,
  MAX_RIDE_MEMBERS,
  parseMemberIds,
  parseNewRide,
  parseRideChanges,
  readClientId,
  tooManyMembers,
} from '../validation';
import { expenseListStatement, type ExpenseRow, toExpense } from './expenses';

interface RideRow {
  id: number;
  name: string;
  date: string;
  status: 'open' | 'closed';
  createdBy: number;
  payerId: number;
}

const RIDE_COLUMNS = 'id, name, ride_date AS date, status, created_by AS createdBy, payer_id AS payerId';

const membersStatement = (db: D1Database, rideId: number) =>
  db
    .prepare(
      `SELECT m.user_id AS userId, u.username, u.display_name AS displayName, m.position,
         (SELECT COALESCE(SUM(s.share_centavos), 0) FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
          WHERE e.ride_id = m.ride_id AND s.user_id = m.user_id) AS totalCentavos
       FROM ride_members m JOIN users u ON u.id = m.user_id
       WHERE m.ride_id = ? ORDER BY m.position`,
    )
    .bind(rideId);

/** Refuses ids that are not accounts. Accounts are never deleted, so this cannot go stale. */
async function requireUsers(db: D1Database, ids: number[], field: string): Promise<void> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM users WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids))
    .first<{ n: number }>();
  if (row!.n !== ids.length) throw errors.validation({ [field]: 'Pumili mula sa list.' });
}

export async function listRides(db: D1Database, userId: number) {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.name, r.ride_date AS date, r.status,
         (SELECT COALESCE(SUM(e.amount_centavos), 0) FROM expenses e WHERE e.ride_id = r.id) AS totalCentavos,
         (SELECT COALESCE(SUM(s.share_centavos), 0) FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
          WHERE e.ride_id = r.id AND s.user_id = ?1) AS myShareCentavos,
         r.payer_id AS payerId, p.display_name AS payerName, p.username AS payerUsername
       FROM rides r JOIN ride_members m ON m.ride_id = r.id AND m.user_id = ?1
       JOIN users p ON p.id = r.payer_id
       ORDER BY r.ride_date DESC, r.id DESC`,
    )
    .bind(userId)
    .all<{
      id: number;
      name: string;
      date: string;
      status: string;
      totalCentavos: number;
      myShareCentavos: number;
      payerId: number;
      payerName: string;
      payerUsername: string;
    }>();
  return { rides: results, myTotalCentavos: results.reduce((sum, ride) => sum + ride.myShareCentavos, 0) };
}

export async function createRide(db: D1Database, userId: number, body: Body) {
  const byKey = (clientId: string) =>
    db.prepare(`SELECT ${RIDE_COLUMNS} FROM rides WHERE created_by = ? AND client_id = ?`).bind(userId, clientId);

  // A repeat of an earlier request gets the same ride, as it is now. The creator is always a member.
  const key = readClientId(body);
  if (key !== null) {
    const existing = await byKey(key).first<RideRow>();
    if (existing) return existing;
  }
  const ride = parseNewRide(body);

  // Join order: creator, payer, then the request's order.
  const memberIds = [...new Set([userId, ride.payerId, ...ride.memberIds])];
  if (memberIds.length > MAX_RIDE_MEMBERS) throw tooManyMembers();
  await requireUsers(db, [...new Set([userId, ride.payerId])], 'payerId');
  await requireUsers(db, memberIds, 'memberIds');

  // One transaction. Of two requests with the same key, the second inserts nothing and reads the first's ride.
  const [, , saved] = await db.batch<RideRow>([
    db
      .prepare(
        `INSERT INTO rides (name, ride_date, created_by, payer_id, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (created_by, client_id) DO NOTHING`,
      )
      .bind(ride.name, ride.date, userId, ride.payerId, ride.clientId, new Date().toISOString()),
    // Only while it has no members: a ride from an earlier request already has them.
    db
      .prepare(
        `INSERT INTO ride_members (ride_id, user_id, position)
         SELECT r.id, j.value, j.key + 1 FROM rides r, json_each(?3) j
         WHERE r.created_by = ?1 AND r.client_id = ?2
           AND NOT EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = r.id)`,
      )
      .bind(userId, ride.clientId, JSON.stringify(memberIds)),
    byKey(ride.clientId),
  ]);
  return saved!.results[0]!;
}

export async function getRide(db: D1Database, rideId: number, userId: number) {
  const access = await loadRideAccess(db, rideId, userId);
  authorize(userId, access, { type: 'view' });

  // One batch, so ride, members, totals and shares are from the same moment.
  const [rides, members, expenses] = await db.batch([
    db.prepare(`SELECT ${RIDE_COLUMNS} FROM rides WHERE id = ?`).bind(rideId),
    membersStatement(db, rideId),
    expenseListStatement(db, rideId),
  ]);
  const ride = rides!.results[0] as RideRow | undefined;
  const memberRows = members!.results as { userId: number }[];
  if (!ride || !memberRows.some((member) => member.userId === userId)) throw errors.notFound();

  const isPayer = ride.payerId === userId;
  return {
    ride,
    members: memberRows,
    expenses: (expenses!.results as unknown as ExpenseRow[]).map((row) => toExpense(row, userId)),
    can: { manage: isPayer || ride.createdBy === userId, changePayer: isPayer && ride.status === 'open' },
  };
}

/** Every requested change is checked against the current ride; the strongest refusal wins. */
function authorizeChanges(
  userId: number,
  ride: RideAccess | null,
  body: Body,
): asserts ride is RideAccess {
  const actions: RideAction['type'][] = [];
  if (body.name !== undefined || body.date !== undefined) actions.push('editDetails');
  if (body.payerId !== undefined) actions.push('changePayer');
  if (body.status === 'closed') actions.push('close');
  if (body.status === 'open') actions.push('reopen');
  // Nothing recognised (empty, invalid body or unknown status) is still a manage request.
  if (actions.length === 0 || (body.status !== undefined && body.status !== 'open' && body.status !== 'closed')) {
    actions.push('editDetails');
  }
  const refusals = actions
    .map((type) => checkRide(userId, ride, { type } as RideAction))
    .filter((refusal): refusal is ApiError => refusal !== null)
    .sort((a, b) => (a.status === 404 ? -1 : b.status === 404 ? 1 : a.status - b.status));
  if (refusals[0]) throw refusals[0];
}

export function updateRide(db: D1Database, rideId: number, userId: number, body: Body, bodyError: unknown) {
  return retryGuarded(async () => {
    const access = await loadRideAccess(db, rideId, userId);
    authorizeChanges(userId, access, body);
    if (bodyError) throw bodyError;
    const { name, date, payerId, status } = parseRideChanges(body);
    if (payerId !== undefined) {
      const member = await db
        .prepare('SELECT 1 FROM ride_members WHERE ride_id = ? AND user_id = ?')
        .bind(rideId, payerId)
        .first();
      if (!member) {
        // The ride may have changed since it was read: refuse for that reason first.
        authorizeChanges(userId, await loadRideAccess(db, rideId, userId), body);
        throw errors.validation({ payerId: 'Dapat member ng ride ang payer.' });
      }
    }

    // One statement: the conditions are judged on the ride as it was before this change.
    const reopenOnly = status === 'open' && name === undefined && date === undefined && payerId === undefined;
    return db
      .prepare(
        `UPDATE rides SET
           name = COALESCE(?3, name),
           ride_date = COALESCE(?4, ride_date),
           payer_id = COALESCE(?5, payer_id),
           status = COALESCE(?6, status),
           closed_at = CASE ?6 WHEN 'closed' THEN ?7 WHEN 'open' THEN NULL ELSE closed_at END
         WHERE id = ?1
           AND EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = rides.id AND m.user_id = ?2)
           AND (payer_id = ?2 OR (created_by = ?2 AND ?5 IS NULL))
           AND (status = 'open' OR ?8 = 1)
           AND (?5 IS NULL OR EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = rides.id AND m.user_id = ?5))
         RETURNING ${RIDE_COLUMNS}`,
      )
      .bind(
        rideId,
        userId,
        name ?? null,
        date ?? null,
        payerId ?? null,
        status ?? null,
        new Date().toISOString(),
        Number(reopenOnly),
      )
      .first<RideRow>();
  });
}

/**
 * Replaces the member list in one batch: removals and additions are worked out by the database from
 * the list at write time, under one guard. The creator and the payer always stay.
 */
export function setMembers(db: D1Database, rideId: number, userId: number, body: Body, bodyError: unknown) {
  return retryGuarded(async () => {
    const access = await loadRideAccess(db, rideId, userId);
    authorize(userId, access, { type: 'manageMembers' });
    if (bodyError) throw bodyError;
    const requested = parseMemberIds(body);
    const desired = [...new Set([access.createdBy, access.payerId, ...requested])];
    if (desired.length > MAX_RIDE_MEMBERS) throw tooManyMembers();
    await requireUsers(db, desired, 'memberIds');

    // ?1 ride, ?2 caller, ?3 wanted ids, ?4 member limit
    const guard = `EXISTS (SELECT 1 FROM rides r WHERE r.id = ?1 AND r.status = 'open'
        AND (r.created_by = ?2 OR r.payer_id = ?2)
        AND EXISTS (SELECT 1 FROM ride_members c WHERE c.ride_id = r.id AND c.user_id = ?2)
        AND json_array_length(?3) + (r.payer_id NOT IN (SELECT value FROM json_each(?3))) <= ?4
        AND NOT EXISTS (
          SELECT 1 FROM ride_members x
          WHERE x.ride_id = r.id AND x.user_id NOT IN (SELECT value FROM json_each(?3))
            AND x.user_id NOT IN (r.created_by, r.payer_id)
            AND (EXISTS (SELECT 1 FROM expenses e WHERE e.ride_id = r.id AND e.created_by = x.user_id)
              OR EXISTS (SELECT 1 FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
                         WHERE e.ride_id = r.id AND s.user_id = x.user_id))))`;
    const params = [rideId, userId, JSON.stringify(desired), MAX_RIDE_MEMBERS] as const;

    const [, , allowed, members] = await db.batch([
      db
        .prepare(
          `DELETE FROM ride_members
           WHERE ride_id = ?1 AND user_id NOT IN (SELECT value FROM json_each(?3))
             AND user_id NOT IN (SELECT created_by FROM rides WHERE id = ?1 UNION SELECT payer_id FROM rides WHERE id = ?1)
             AND ${guard}`,
        )
        .bind(...params),
      db
        .prepare(
          `INSERT INTO ride_members (ride_id, user_id, position)
           SELECT ?1, j.value, (SELECT COALESCE(MAX(position), 0) FROM ride_members WHERE ride_id = ?1) + j.key + 1
           FROM json_each(?3) j
           WHERE j.value NOT IN (SELECT user_id FROM ride_members WHERE ride_id = ?1) AND ${guard}`,
        )
        .bind(...params),
      db.prepare(`SELECT ${guard} AS ok`).bind(...params),
      membersStatement(db, rideId),
    ]);
    if ((allowed!.results[0] as { ok: number }).ok === 1) return members!.results;

    // Refused. If the caller may still manage an open ride, a removal rule is the reason.
    authorize(userId, await loadRideAccess(db, rideId, userId), { type: 'manageMembers' });
    const blocked = await db
      .prepare(
        `SELECT 1 FROM ride_members x JOIN rides r ON r.id = x.ride_id
         WHERE x.ride_id = ?1 AND x.user_id NOT IN (SELECT value FROM json_each(?2))
           AND x.user_id NOT IN (r.created_by, r.payer_id)
           AND (EXISTS (SELECT 1 FROM expenses e WHERE e.ride_id = x.ride_id AND e.created_by = x.user_id)
             OR EXISTS (SELECT 1 FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
                        WHERE e.ride_id = x.ride_id AND s.user_id = x.user_id))`,
      )
      .bind(rideId, JSON.stringify(desired))
      .first();
    if (blocked) throw errors.memberHasExpenses();
    return null;
  });
}

export function deleteRide(db: D1Database, rideId: number, userId: number) {
  return retryGuarded(async () => {
    const access = await loadRideAccess(db, rideId, userId);
    const hasExpenses = (await db.prepare('SELECT 1 FROM expenses WHERE ride_id = ?').bind(rideId).first()) !== null;
    authorize(userId, access, { type: 'deleteRide', hasExpenses });
    const result = await db
      .prepare(
        `DELETE FROM rides WHERE id = ?1 AND status = 'open' AND (created_by = ?2 OR payer_id = ?2)
           AND EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = rides.id AND m.user_id = ?2)
           AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.ride_id = rides.id)`,
      )
      .bind(rideId, userId)
      .run();
    return result.meta.changes > 0 ? true : null;
  });
}
