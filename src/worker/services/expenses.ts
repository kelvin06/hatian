import { errors } from '../errors';
import { authorize, checkRide, loadExpenseAccess, loadRideAccess } from '../permissions';
import { retryGuarded } from '../retry';
import { splitAmount, type Share } from '../split';
import { type Body, type Category, parseExpenseChanges, parseNewExpense, readClientId } from '../validation';

export interface ExpenseRow {
  id: number;
  category: Category;
  description: string;
  amountCentavos: number;
  createdBy: number;
  createdByName: string;
  updatedAt: string;
  status: 'open' | 'closed';
  payerId: number;
  /** JSON array of {userId, shareCentavos, position}. */
  shares: string;
}

/** One query for any number of expenses and their shares. */
const EXPENSE_SELECT = `SELECT e.id, e.category, e.description, e.amount_centavos AS amountCentavos,
    e.created_by AS createdBy, u.display_name AS createdByName, e.updated_at AS updatedAt,
    r.status, r.payer_id AS payerId,
    (SELECT json_group_array(json_object('userId', s.user_id, 'shareCentavos', s.share_centavos, 'position', m.position))
     FROM expense_shares s LEFT JOIN ride_members m ON m.ride_id = e.ride_id AND m.user_id = s.user_id
     WHERE s.expense_id = e.id) AS shares
  FROM expenses e JOIN rides r ON r.id = e.ride_id JOIN users u ON u.id = e.created_by`;

export const expenseListStatement = (db: D1Database, rideId: number) =>
  db.prepare(`${EXPENSE_SELECT} WHERE e.ride_id = ? ORDER BY e.id`).bind(rideId);

const sortedShares = (row: ExpenseRow): Share[] =>
  (JSON.parse(row.shares) as (Share & { position: number })[])
    .sort((a, b) => a.position - b.position)
    .map(({ userId, shareCentavos }) => ({ userId, shareCentavos }));

export const toExpense = (row: ExpenseRow, userId: number) => ({
  id: row.id,
  category: row.category,
  description: row.description,
  amountCentavos: row.amountCentavos,
  createdBy: row.createdBy,
  createdByName: row.createdByName,
  shares: sortedShares(row),
  canEdit: row.status === 'open' && (row.payerId === userId || row.createdBy === userId),
});

interface Position {
  userId: number;
  position: number;
}

/** The chosen members with their join positions, in join order. Null unless all are in the ride. */
async function includedMembers(db: D1Database, rideId: number, memberIds: number[]): Promise<Position[] | null> {
  const { results } = await db
    .prepare(
      `SELECT user_id AS userId, position FROM ride_members
       WHERE ride_id = ? AND user_id IN (SELECT value FROM json_each(?)) ORDER BY position`,
    )
    .bind(rideId, JSON.stringify(memberIds))
    .all<Position>();
  return results.length === memberIds.length ? results : null;
}

const notInRide = () => errors.validation({ memberIds: 'Members lang ng ride na ito ang puwedeng piliin.' });

/** SQL condition: every member in the JSON parameter is still in the ride at the same position. */
const sameMembers = (rideId: string, members: string) =>
  `(SELECT COUNT(*) FROM json_each(${members}) j JOIN ride_members p
      ON p.ride_id = ${rideId} AND p.user_id = j.value ->> 'userId' AND p.position = j.value ->> 'position')
    = json_array_length(${members})`;

const splitAmong = (amountCentavos: number, members: Position[]) =>
  JSON.stringify(splitAmount(amountCentavos, members.map((member) => member.userId)));

export function addExpense(db: D1Database, rideId: number, userId: number, body: Body, bodyError: unknown) {
  return retryGuarded(async () => {
    const access = await loadRideAccess(db, rideId, userId);
    authorize(userId, access, { type: 'view' });

    // A repeat of an earlier request gets the same expense, even if the ride has closed since.
    const clientId = readClientId(body);
    if (clientId !== null) {
      const existing = await db
        .prepare(`${EXPENSE_SELECT} WHERE e.ride_id = ? AND e.created_by = ? AND e.client_id = ?`)
        .bind(rideId, userId, clientId)
        .first<ExpenseRow>();
      if (existing) return toExpense(existing, userId);
    }
    authorize(userId, access, { type: 'addExpense' });
    if (bodyError) throw bodyError;
    const expense = parseNewExpense(body);
    const members = await includedMembers(db, rideId, expense.memberIds);
    if (!members) {
      // The ride may have changed since it was read: if so, retry to report the real reason.
      if (checkRide(userId, await loadRideAccess(db, rideId, userId), { type: 'addExpense' })) return null;
      throw notInRide();
    }
    const now = new Date().toISOString();

    const [, , saved] = await db.batch([
      db
        .prepare(
          `INSERT INTO expenses
             (ride_id, category, description, amount_centavos, created_by, client_id, created_at, updated_at)
           SELECT ?1, ?3, ?4, ?5, ?2, ?6, ?7, ?7 FROM rides r
           WHERE r.id = ?1 AND r.status = 'open'
             AND EXISTS (SELECT 1 FROM ride_members c WHERE c.ride_id = r.id AND c.user_id = ?2)
             AND ${sameMembers('?1', '?8')}
           ON CONFLICT (ride_id, created_by, client_id) DO NOTHING`,
        )
        .bind(
          rideId,
          userId,
          expense.category,
          expense.description,
          expense.amountCentavos,
          expense.clientId,
          now,
          JSON.stringify(members),
        ),
      // Found by its own unique key, and only while it has no shares: if the insert above added
      // nothing, there is either no such expense or one that already has its shares.
      db
        .prepare(
          `INSERT INTO expense_shares (expense_id, user_id, share_centavos)
           SELECT e.id, j.value ->> 'userId', j.value ->> 'shareCentavos'
           FROM expenses e, json_each(?4) j
           WHERE e.ride_id = ?1 AND e.created_by = ?2 AND e.client_id = ?3
             AND NOT EXISTS (SELECT 1 FROM expense_shares s WHERE s.expense_id = e.id)`,
        )
        .bind(rideId, userId, expense.clientId, splitAmong(expense.amountCentavos, members)),
      db
        .prepare(`${EXPENSE_SELECT} WHERE e.ride_id = ? AND e.created_by = ? AND e.client_id = ?`)
        .bind(rideId, userId, expense.clientId),
    ]);
    const row = saved!.results[0] as ExpenseRow | undefined;
    return row ? toExpense(row, userId) : null;
  });
}

export function updateExpense(db: D1Database, expenseId: number, userId: number, body: Body, bodyError: unknown) {
  return retryGuarded(async () => {
    const access = await loadExpenseAccess(db, expenseId, userId);
    if (!access) throw errors.notFound();
    const { rideId, expenseCreatedBy, ride } = access;
    authorize(userId, ride, { type: 'editExpense', expenseCreatedBy });
    if (bodyError) throw bodyError;
    const changes = parseExpenseChanges(body);

    const current = await db.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(expenseId).first<ExpenseRow>();
    if (!current) return null;
    if (Object.values(changes).every((value) => value === undefined)) return toExpense(current, userId);

    const resplit = changes.amountCentavos !== undefined || changes.memberIds !== undefined;
    const members = resplit
      ? await includedMembers(db, rideId, changes.memberIds ?? sortedShares(current).map((share) => share.userId))
      : [];
    if (!members) {
      // Without a new list, a missing member means the split was changed since it was read: retry.
      if (!changes.memberIds) return null;
      // So may the expense or ride have been: if so, retry to report the real reason.
      const latest = await loadExpenseAccess(db, expenseId, userId);
      if (!latest || checkRide(userId, latest.ride, { type: 'editExpense', expenseCreatedBy })) return null;
      throw notInRide();
    }
    const amount = changes.amountCentavos ?? current.amountCentavos;
    // Always later than the version read, so it identifies exactly that version.
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString();

    // ?1 expense, ?2 caller, ?3 version read, ?4 members of the new split
    const guard = `EXISTS (SELECT 1 FROM expenses e JOIN rides r ON r.id = e.ride_id
        WHERE e.id = ?1 AND e.updated_at = ?3 AND r.status = 'open'
          AND (r.payer_id = ?2 OR e.created_by = ?2)
          AND EXISTS (SELECT 1 FROM ride_members c WHERE c.ride_id = r.id AND c.user_id = ?2)
          AND ${sameMembers('r.id', '?4')})`;
    const params = [expenseId, userId, current.updatedAt, JSON.stringify(members)] as const;

    const update = db
      .prepare(
        `UPDATE expenses SET category = ?5, description = ?6, amount_centavos = ?7, updated_at = ?8
         WHERE id = ?1 AND ${guard}`,
      )
      .bind(...params, changes.category ?? current.category, changes.description ?? current.description, amount, updatedAt);
    const select = db.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(expenseId);

    // The update comes last: the guard of the share statements names the version it replaces.
    const results = await db.batch(
      resplit
        ? [
            db.prepare(`DELETE FROM expense_shares WHERE expense_id = ?1 AND ${guard}`).bind(...params),
            db
              .prepare(
                `INSERT INTO expense_shares (expense_id, user_id, share_centavos)
                 SELECT ?1, j.value ->> 'userId', j.value ->> 'shareCentavos' FROM json_each(?5) j
                 WHERE ${guard}`,
              )
              .bind(...params, splitAmong(amount, members)),
            update,
            select,
          ]
        : [update, select],
    );
    const written = results[results.length - 2]!.meta.changes > 0;
    const row = results[results.length - 1]!.results[0] as ExpenseRow | undefined;
    return written && row ? toExpense(row, userId) : null;
  });
}

export function deleteExpense(db: D1Database, expenseId: number, userId: number) {
  return retryGuarded(async () => {
    const access = await loadExpenseAccess(db, expenseId, userId);
    if (!access) throw errors.notFound();
    authorize(userId, access.ride, { type: 'deleteExpense', expenseCreatedBy: access.expenseCreatedBy });
    // Its shares go with it (ON DELETE CASCADE).
    const result = await db
      .prepare(
        `DELETE FROM expenses WHERE id = ?1 AND EXISTS (SELECT 1 FROM rides r WHERE r.id = expenses.ride_id
           AND r.status = 'open' AND (r.payer_id = ?2 OR expenses.created_by = ?2)
           AND EXISTS (SELECT 1 FROM ride_members c WHERE c.ride_id = r.id AND c.user_id = ?2))`,
      )
      .bind(expenseId, userId)
      .run();
    return result.meta.changes > 0 ? true : null;
  });
}
