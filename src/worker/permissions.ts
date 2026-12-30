/**
 * Server-side permission rules for rides and expenses (spec table plus clarifications).
 * Ride and expense routes must load access fresh on every request and call `authorize`
 * before validating the body, which gives the check order 401, 404, 403, 409, 400.
 * Write statements repeat the status and permission guard (see services/). The one exception to the
 * closed-ride refusal is a repeated expense `clientId`, answered after the membership check.
 */
import { type ApiError, errors } from './errors';

export interface RideAccess {
  status: 'open' | 'closed';
  createdBy: number;
  payerId: number;
  isMember: boolean;
}

export type RideAction =
  | { type: 'view' }
  | { type: 'addExpense' }
  | { type: 'editExpense'; expenseCreatedBy: number }
  | { type: 'deleteExpense'; expenseCreatedBy: number }
  | { type: 'manageMembers' }
  /** Rename or change the date. */
  | { type: 'editDetails' }
  | { type: 'changePayer' }
  | { type: 'close' }
  | { type: 'reopen' }
  | { type: 'deleteRide'; hasExpenses: boolean };

function isAllowed(userId: number, ride: RideAccess, action: RideAction): boolean {
  const isPayer = userId === ride.payerId;
  const isManager = isPayer || userId === ride.createdBy;
  switch (action.type) {
    case 'view':
    case 'addExpense':
      return true;
    case 'editExpense':
    case 'deleteExpense':
      return isPayer || userId === action.expenseCreatedBy;
    case 'changePayer':
      return isPayer;
    case 'manageMembers':
    case 'editDetails':
    case 'close':
    case 'reopen':
    case 'deleteRide':
      return isManager;
  }
}

/** Returns why the action is refused, or null when it is allowed. A missing ride is null. */
export function checkRide(userId: number, ride: RideAccess | null, action: RideAction): ApiError | null {
  if (!ride || !ride.isMember) return errors.notFound();
  if (!isAllowed(userId, ride, action)) return errors.forbidden();
  if (ride.status === 'closed' && action.type !== 'view' && action.type !== 'reopen') return errors.rideClosed();
  if (action.type === 'deleteRide' && action.hasExpenses) return errors.rideHasExpenses();
  return null;
}

export function authorize(userId: number, ride: RideAccess | null, action: RideAction): asserts ride is RideAccess {
  const refusal = checkRide(userId, ride, action);
  if (refusal) throw refusal;
}

interface AccessRow {
  status: 'open' | 'closed';
  created_by: number;
  payer_id: number;
  is_member: number;
}

const toAccess = (row: AccessRow): RideAccess => ({
  status: row.status,
  createdBy: row.created_by,
  payerId: row.payer_id,
  isMember: row.is_member === 1,
});

export async function loadRideAccess(db: D1Database, rideId: number, userId: number): Promise<RideAccess | null> {
  const row = await db
    .prepare(
      `SELECT r.status, r.created_by, r.payer_id,
         EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = r.id AND m.user_id = ?1) AS is_member
       FROM rides r WHERE r.id = ?2`,
    )
    .bind(userId, rideId)
    .first<AccessRow>();
  return row ? toAccess(row) : null;
}

/** For routes addressed by expense id. */
export async function loadExpenseAccess(
  db: D1Database,
  expenseId: number,
  userId: number,
): Promise<{ rideId: number; expenseCreatedBy: number; ride: RideAccess } | null> {
  const row = await db
    .prepare(
      `SELECT e.ride_id, e.created_by AS expense_created_by, r.status, r.created_by, r.payer_id,
         EXISTS (SELECT 1 FROM ride_members m WHERE m.ride_id = r.id AND m.user_id = ?1) AS is_member
       FROM expenses e JOIN rides r ON r.id = e.ride_id WHERE e.id = ?2`,
    )
    .bind(userId, expenseId)
    .first<AccessRow & { ride_id: number; expense_created_by: number }>();
  return row ? { rideId: row.ride_id, expenseCreatedBy: row.expense_created_by, ride: toAccess(row) } : null;
}
