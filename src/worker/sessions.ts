import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { randomToken, sha256Hex } from './crypto';
import type { AppEnv, SessionUser } from './env';
import { errors } from './errors';

export const SESSION_COOKIE = 'hatian_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const COOKIE_OPTIONS = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' } as const;

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  is_admin: number;
}

export const toSessionUser = (row: UserRow): SessionUser => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  isAdmin: row.is_admin === 1,
});

/**
 * Creates a session and sets the cookie. The insert only happens while the password hash that was
 * just checked or written is still current, so a login racing a password reset cannot survive it.
 */
export async function startSession(c: Context<AppEnv>, userId: number, passwordHash: string): Promise<boolean> {
  const token = randomToken();
  const now = new Date();
  const [, inserted] = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(userId, now.toISOString()),
    c.env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       SELECT ?, id, ? FROM users WHERE id = ? AND password_hash = ?`,
    ).bind(await sha256Hex(token), new Date(now.getTime() + SESSION_SECONDS * 1000).toISOString(), userId, passwordHash),
  ]);
  if (inserted!.meta.changes === 0) return false;
  setCookie(c, SESSION_COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_SECONDS });
  return true;
}

export async function endSession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, COOKIE_OPTIONS);
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) throw errors.unauthorized();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.is_admin
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<UserRow>();
  if (!row) throw errors.unauthorized();
  c.set('user', toSessionUser(row));
  await next();
});

/** Use after requireAuth. */
export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user').isAdmin) throw errors.forbidden();
  await next();
});
