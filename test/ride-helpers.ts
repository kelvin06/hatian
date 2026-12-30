import { env } from 'cloudflare:workers';
import { sha256Hex } from '../src/worker/crypto';
import { call, type Options } from './helpers';

export interface User {
  id: number;
  cookie: string;
}

/** A user with a session, inserted directly: these tests are not about passwords. */
export async function makeUser(username: string, isAdmin = false): Promise<User> {
  const row = await env.DB.prepare(
    `INSERT INTO users (username, display_name, password_hash, password_salt, password_iterations, is_admin, created_at)
     VALUES (?, ?, 'x', 'x', 1, ?, '2026-01-01T00:00:00.000Z') RETURNING id`,
  )
    .bind(username, `Name ${username}`, Number(isAdmin))
    .first<{ id: number }>();
  const token = `token-${username}`;
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256Hex(token), row!.id, '2999-01-01T00:00:00.000Z')
    .run();
  return { id: row!.id, cookie: `hatian_session=${token}` };
}

export const as = (user: User | null, method: string, path: string, body?: unknown, options: Options = {}) =>
  call(method, path, { body, cookie: user?.cookie, ...options });

let clientIds = 0;
export const newClientId = () => `c-${(clientIds += 1)}`;

/** creator and payer differ; member is a plain member; outsider and admin are not in the ride. */
export async function makeRide() {
  const admin = await makeUser('admin', true);
  const creator = await makeUser('creator');
  const payer = await makeUser('payer');
  const member = await makeUser('member');
  const author = await makeUser('author');
  const outsider = await makeUser('outsider');
  const response = await as(creator, 'POST', '/api/rides', {
    clientId: newClientId(),
    name: 'Tagaytay',
    date: '2026-12-20',
    payerId: payer.id,
    memberIds: [member.id, author.id],
  });
  const rideId = response.json.id as number;
  return { admin, creator, payer, member, author, outsider, rideId };
}

export const expenseBody = (memberIds: number[], extra: Record<string, unknown> = {}) => ({
  clientId: newClientId(),
  category: 'food',
  description: 'Lunch',
  amountCentavos: 1000,
  memberIds,
  ...extra,
});

export async function addExpense(user: User, rideId: number, memberIds: number[], extra: Record<string, unknown> = {}) {
  const response = await as(user, 'POST', `/api/rides/${rideId}/expenses`, expenseBody(memberIds, extra));
  return { ...response, id: response.json?.id as number };
}

/** Every stored expense: shares are integers, sum to the amount, differ by at most 1, and go to members. */
export async function invariantBreaks(): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM expenses e WHERE
       COALESCE((SELECT SUM(share_centavos) FROM expense_shares s WHERE s.expense_id = e.id), 0) <> e.amount_centavos
       OR (SELECT MAX(share_centavos) - MIN(share_centavos) FROM expense_shares s WHERE s.expense_id = e.id) > 1
       OR EXISTS (SELECT 1 FROM expense_shares s WHERE s.expense_id = e.id AND s.user_id NOT IN
         (SELECT user_id FROM ride_members m WHERE m.ride_id = e.ride_id))`,
  ).first<{ n: number }>();
  return row!.n;
}

export const snapshot = async (): Promise<string> =>
  JSON.stringify(
    await env.DB.batch(
      ['rides', 'ride_members', 'expenses', 'expense_shares'].map((table) =>
        env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`),
      ),
    ).then((results) => results.map((result) => result.results)),
  );
