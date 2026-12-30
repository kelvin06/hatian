import type { Context } from 'hono';
import { errors } from './errors';

export type Body = Record<string, unknown>;

/** Every request body must be a JSON object. Unknown properties are ignored by the callers. */
export async function readBody(c: Context): Promise<Body> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw errors.validation(undefined, 'Send a valid JSON body.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw errors.validation(undefined, 'Send a valid JSON body.');
  }
  return body as Body;
}

const USERNAME_PATTERN = /^[A-Za-z0-9_.]{3,30}$/;
const length = (text: string) => [...text].length;

function usernameError(value: unknown): string | null {
  return typeof value === 'string' && USERNAME_PATTERN.test(value)
    ? null
    : 'Username: 3-30 letters, numbers, _ or .';
}

function displayNameError(value: unknown): string | null {
  const size = typeof value === 'string' ? length(value.trim()) : 0;
  return size >= 1 && size <= 40 ? null : 'Display name: 1 to 40 characters.';
}

function passwordError(value: unknown): string | null {
  if (typeof value !== 'string' || length(value) < 8) return 'Dapat at least 8 characters ang password.';
  return length(value) > 128 ? 'Hanggang 128 characters lang ang password.' : null;
}

function check(results: Record<string, string | null>): void {
  const fields = Object.fromEntries(Object.entries(results).filter((e): e is [string, string] => e[1] !== null));
  if (Object.keys(fields).length > 0) throw errors.validation(fields);
}

export interface NewAccount {
  username: string;
  displayName: string;
  password: string;
}

export function parseNewAccount(body: Body): NewAccount {
  check({
    username: usernameError(body.username),
    displayName: displayNameError(body.displayName),
    password: passwordError(body.password),
  });
  return {
    username: body.username as string,
    displayName: (body.displayName as string).trim(),
    password: body.password as string,
  };
}

export function parseNewPassword(body: Body): string {
  check({ password: passwordError(body.password) });
  return body.password as string;
}

/** Login only bounds the size: the account rules must not reveal which names could exist. */
export function parseCredentials(body: Body): { username: string; password: string } {
  const { username, password } = body;
  check({
    username: typeof username === 'string' && username.length >= 1 && username.length <= 100 ? null : 'Ilagay ang username mo.',
    password: typeof password === 'string' && password.length >= 1 && password.length <= 1024 ? null : 'Ilagay ang password mo.',
  });
  return { username: username as string, password: password as string };
}

export type LinkRequest = { kind: 'invite' } | { kind: 'reset'; userId: number };

export function parseLinkRequest(body: Body): LinkRequest {
  const { kind, userId } = body;
  if (kind === 'invite') {
    check({ userId: userId === undefined ? null : 'Do not send a user for an invite link.' });
    return { kind };
  }
  if (kind === 'reset') {
    check({ userId: Number.isSafeInteger(userId) && (userId as number) > 0 ? null : 'Pumili ng member.' });
    return { kind, userId: userId as number };
  }
  throw errors.validation({ kind: 'Kind must be invite or reset.' });
}

/** Ids come from the path. Anything that cannot be an id is the same 404 as an unknown one. */
export function parseId(text: string): number {
  const id = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(id)) throw errors.notFound();
  return id;
}

/**
 * For routes where the permission check needs the body, or comes before the body is judged:
 * the body error is held back so that 404, 403 and 409 are reported first.
 */
export async function peekBody(c: Context): Promise<{ body: Body; bodyError: unknown }> {
  try {
    return { body: await readBody(c), bodyError: null };
  } catch (error) {
    return { body: {}, bodyError: error };
  }
}

export const MAX_RIDE_MEMBERS = 50;
const MAX_AMOUNT_CENTAVOS = 100_000_000;
const MAX_CLIENT_ID_LENGTH = 100;
const CATEGORIES = ['transient', 'food', 'liquor', 'transport', 'other'] as const;

export type Category = (typeof CATEGORIES)[number];

export const tooManyMembers = () => {
  const message = `Hanggang ${MAX_RIDE_MEMBERS} members lang ang isang ride.`;
  return errors.validation({ memberIds: message });
};

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

function rideNameError(value: unknown): string | null {
  const size = typeof value === 'string' ? length(value.trim()) : 0;
  return size >= 1 && size <= 60 ? null : 'Ilagay ang ride name.';
}

/** A real calendar date as YYYY-MM-DD; past and future are both fine. */
function dateError(value: unknown): string | null {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)) return null;
  }
  return 'Pumili ng date.';
}

const payerError = (value: unknown) => (isId(value) ? null : 'Piliin kung sino ang payer.');

const memberListError = (value: unknown) =>
  Array.isArray(value) && value.every(isId) ? null : 'Pumili mula sa list.';

const shareListError = (value: unknown) =>
  Array.isArray(value) && value.length === 0 ? 'Pumili ng kahit isang member.' : memberListError(value);

const categoryError = (value: unknown) =>
  (CATEGORIES as readonly unknown[]).includes(value) ? null : 'Pumili ng category.';

const descriptionError = (value: unknown) =>
  typeof value === 'string' && length(value.trim()) <= 80 ? null : 'Hanggang 80 characters lang ang description.';

const amountError = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_AMOUNT_CENTAVOS
    ? null
    : 'Mag-enter ng amount mula ₱0.01 hanggang ₱1,000,000.00.';

/** Runs a field's rule only when the field was sent. */
const optional = (value: unknown, rule: (value: unknown) => string | null) =>
  value === undefined ? null : rule(value);

const unique = (ids: unknown) => [...new Set(ids as number[])];

const clientIdError = (clientId: string | null) =>
  clientId === null ? `Send a client id of 1-${MAX_CLIENT_ID_LENGTH} characters.` : null;

export interface NewRide {
  clientId: string;
  name: string;
  date: string;
  payerId: number;
  memberIds: number[];
}

export function parseNewRide(body: Body): NewRide {
  const clientId = readClientId(body);
  check({
    clientId: clientIdError(clientId),
    name: rideNameError(body.name),
    date: dateError(body.date),
    payerId: payerError(body.payerId),
    memberIds: memberListError(body.memberIds),
  });
  return {
    clientId: clientId!,
    name: (body.name as string).trim(),
    date: body.date as string,
    payerId: body.payerId as number,
    memberIds: unique(body.memberIds),
  };
}

export interface RideChanges {
  name?: string;
  date?: string;
  payerId?: number;
  status?: 'open' | 'closed';
}

export function parseRideChanges(body: Body): RideChanges {
  const { name, date, payerId, status } = body;
  check({
    name: optional(name, rideNameError),
    date: optional(date, dateError),
    payerId: optional(payerId, payerError),
    status: status === undefined || status === 'open' || status === 'closed' ? null : 'Status must be open or closed.',
  });
  return {
    name: (name as string | undefined)?.trim(),
    date: date as string | undefined,
    payerId: payerId as number | undefined,
    status: status as RideChanges['status'],
  };
}

export function parseMemberIds(body: Body): number[] {
  check({ memberIds: memberListError(body.memberIds) });
  return unique(body.memberIds);
}

/** The client's key for one "create ride" or "add expense" action, or null when unusable. */
export function readClientId(body: Body): string | null {
  const { clientId } = body;
  return typeof clientId === 'string' && clientId.length >= 1 && clientId.length <= MAX_CLIENT_ID_LENGTH
    ? clientId
    : null;
}

export interface NewExpense {
  clientId: string;
  category: Category;
  description: string;
  amountCentavos: number;
  memberIds: number[];
}

export function parseNewExpense(body: Body): NewExpense {
  const clientId = readClientId(body);
  const description = body.description === undefined ? '' : body.description;
  check({
    clientId: clientIdError(clientId),
    category: categoryError(body.category),
    description: descriptionError(description),
    amountCentavos: amountError(body.amountCentavos),
    memberIds: shareListError(body.memberIds),
  });
  return {
    clientId: clientId!,
    category: body.category as Category,
    description: (description as string).trim(),
    amountCentavos: body.amountCentavos as number,
    memberIds: unique(body.memberIds),
  };
}

export type ExpenseChanges = Partial<Omit<NewExpense, 'clientId'>>;

export function parseExpenseChanges(body: Body): ExpenseChanges {
  const { category, description, amountCentavos, memberIds } = body;
  check({
    category: optional(category, categoryError),
    description: optional(description, descriptionError),
    amountCentavos: optional(amountCentavos, amountError),
    memberIds: optional(memberIds, shareListError),
  });
  return {
    category: category as Category | undefined,
    description: (description as string | undefined)?.trim(),
    amountCentavos: amountCentavos as number | undefined,
    memberIds: memberIds === undefined ? undefined : unique(memberIds),
  };
}
