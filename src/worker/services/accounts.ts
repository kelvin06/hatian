import { hashPassword, PBKDF2_ITERATIONS, type PasswordRecord, sameSecret, verifyPassword } from '../crypto';
import { errors } from '../errors';
import { toSessionUser, type UserRow } from '../sessions';
import type { NewAccount } from '../validation';

const MAX_FAILURES = 5;
const LOCK_MILLISECONDS = 15 * 60 * 1000;
const MIN_SETUP_TOKEN_LENGTH = 32;

/** `login_attempts` row for wrong setup keys. Empty, so no login or account can use the same row. */
const SETUP_KEY_ATTEMPTS = '';

/** Checked when the username does not exist, so both cases cost one PBKDF2 run. */
const DUMMY_PASSWORD: PasswordRecord = { hash: '0'.repeat(64), salt: '0'.repeat(32), iterations: PBKDF2_ITERATIONS };

const clearAttempts = (db: D1Database, username: string) =>
  db.prepare('DELETE FROM login_attempts WHERE username = ?').bind(username);

/** For a batch: clears the name's lockout only if the insert before it created this account. */
const clearAttemptsIfCreated = (db: D1Database, username: string, salt: string) =>
  db
    .prepare('DELETE FROM login_attempts WHERE username = ?1 AND EXISTS (SELECT 1 FROM users WHERE username = ?1 AND password_salt = ?2)')
    .bind(username, salt);

export async function hasUsers(db: D1Database): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM users LIMIT 1').first()) !== null;
}

function newUserResult(account: NewAccount, id: number, isAdmin: boolean, passwordHash: string) {
  return {
    user: toSessionUser({ id, username: account.username, display_name: account.displayName, is_admin: Number(isAdmin) }),
    passwordHash,
  };
}

/** The emptiness check is inside the insert, so parallel setups create exactly one admin. */
export async function createFirstAdmin(db: D1Database, account: NewAccount) {
  const password = await hashPassword(account.password);
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO users (username, display_name, password_hash, password_salt, password_iterations, is_admin, created_at)
         SELECT ?, ?, ?, ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
      )
      .bind(account.username, account.displayName, password.hash, password.salt, password.iterations, new Date().toISOString()),
    clearAttemptsIfCreated(db, account.username, password.salt),
  ]);
  if (inserted!.meta.changes === 0) throw errors.setupDone();
  return newUserResult(account, inserted!.meta.last_row_id, true, password.hash);
}

/**
 * Creates the account and consumes the invite in one transaction. A taken username rolls the
 * batch back, leaving the link usable; a link consumed in between inserts nothing.
 */
export async function registerWithInvite(db: D1Database, tokenHash: string, account: NewAccount) {
  const password = await hashPassword(account.password);
  const now = new Date().toISOString();
  const validInvite = "token_hash = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > ?";
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, password_salt, password_iterations, created_at)
           SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM invites WHERE ${validInvite})`,
        )
        .bind(account.username, account.displayName, password.hash, password.salt, password.iterations, now, tokenHash, now),
      db.prepare(`UPDATE invites SET used_at = ? WHERE ${validInvite}`).bind(now, tokenHash, now),
      clearAttemptsIfCreated(db, account.username, password.salt),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: users.username')) {
      throw errors.usernameTaken();
    }
    throw error;
  }
  if (results[0]!.meta.changes === 0) throw errors.linkInvalid();
  return newUserResult(account, results[0]!.meta.last_row_id, false, password.hash);
}

/** Sets the password, ends every session, clears the lockout and consumes the link, atomically. */
export async function resetPassword(db: D1Database, tokenHash: string, newPassword: string): Promise<void> {
  const password = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const validReset = "token_hash = ? AND kind = 'reset' AND used_at IS NULL AND expires_at > ?";
  const target = `(SELECT user_id FROM invites WHERE ${validReset})`;
  const results = await db.batch([
    db
      .prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ? WHERE id = ${target}`)
      .bind(password.hash, password.salt, password.iterations, tokenHash, now),
    db.prepare(`DELETE FROM sessions WHERE user_id = ${target}`).bind(tokenHash, now),
    db.prepare(`DELETE FROM login_attempts WHERE username = (SELECT username FROM users WHERE id = ${target})`).bind(tokenHash, now),
    db.prepare(`UPDATE invites SET used_at = ? WHERE ${validReset}`).bind(now, tokenHash, now),
  ]);
  if (results[3]!.meta.changes === 0) throw errors.linkInvalid();
}

/**
 * Counts the attempt before the password is checked, in one statement, so parallel guesses cannot
 * get more than MAX_FAILURES checks. The fifth attempt sets the lock; success removes the row.
 * An expired lock starts a new count. Unknown usernames are counted the same way, and so are
 * setup keys (under SETUP_KEY_ATTEMPTS).
 */
async function reserveAttempt(db: D1Database, username: string): Promise<void> {
  const now = new Date();
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (username, failures, locked_until, updated_at) VALUES (?1, 1, NULL, ?2)
       ON CONFLICT (username) DO UPDATE SET
         updated_at = ?2,
         failures = CASE WHEN locked_until <= ?2 THEN 1 ELSE failures + 1 END,
         locked_until = CASE
           WHEN locked_until <= ?2 THEN NULL
           WHEN locked_until IS NOT NULL THEN locked_until
           WHEN failures + 1 >= ?4 THEN ?3
         END
       RETURNING failures`,
    )
    .bind(username, now.toISOString(), new Date(now.getTime() + LOCK_MILLISECONDS).toISOString(), MAX_FAILURES)
    .first<{ failures: number }>();
  if (row!.failures > MAX_FAILURES) throw errors.locked();
}

/**
 * Guards setup and admin recovery, which share one lockout. Fails closed: with no SETUP_TOKEN, or
 * one that is too short, every value is refused.
 */
export async function checkSetupKey(db: D1Database, expected: string | undefined, given: unknown): Promise<void> {
  if (!expected || expected.length < MIN_SETUP_TOKEN_LENGTH) {
    console.error(`SETUP_TOKEN is missing or shorter than ${MIN_SETUP_TOKEN_LENGTH} characters.`);
    throw errors.badToken();
  }
  await reserveAttempt(db, SETUP_KEY_ATTEMPTS);
  if (typeof given !== 'string' || !(await sameSecret(given, expected))) throw errors.badToken();
  await clearAttempts(db, SETUP_KEY_ATTEMPTS).run();
}

export async function logIn(db: D1Database, username: string, password: string) {
  await reserveAttempt(db, username);
  const row = await db
    .prepare(
      `SELECT id, username, display_name, is_admin, password_hash, password_salt, password_iterations
       FROM users WHERE username = ?`,
    )
    .bind(username)
    .first<UserRow & { password_hash: string; password_salt: string; password_iterations: number }>();
  const record = row
    ? { hash: row.password_hash, salt: row.password_salt, iterations: row.password_iterations }
    : DUMMY_PASSWORD;
  const matches = await verifyPassword(password, record);
  if (!row || !matches) throw errors.badCredentials();
  await clearAttempts(db, username).run();
  return { user: toSessionUser(row), passwordHash: row.password_hash };
}
