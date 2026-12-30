import { randomToken, sha256Hex } from '../crypto';
import { errors } from '../errors';

const LINK_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

export type LinkKind = 'invite' | 'reset';

/**
 * Creates a single-use link. A new reset link replaces the user's older unused ones.
 * The token travels in the URL fragment, which browsers do not send to servers or in Referer.
 */
export async function createLink(
  db: D1Database,
  origin: string,
  createdBy: number,
  kind: LinkKind,
  userId: number | null,
): Promise<{ url: string; expiresAt: string }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + LINK_MILLISECONDS).toISOString();
  const insert = db
    .prepare('INSERT INTO invites (token_hash, kind, user_id, created_by, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), kind, userId, createdBy, expiresAt);
  if (kind === 'reset') {
    await db.batch([
      db.prepare("DELETE FROM invites WHERE kind = 'reset' AND user_id = ? AND used_at IS NULL").bind(userId),
      insert,
    ]);
  } else {
    await insert.run();
  }
  return { url: `${origin}/${kind === 'invite' ? 'register' : 'reset'}#token=${token}`, expiresAt };
}

export interface ValidLink {
  tokenHash: string;
  kind: LinkKind;
  username: string | null;
}

/** Reads a link without consuming it. Unknown, used and expired links all give 410. */
export async function findLink(db: D1Database, token: unknown, kind?: LinkKind): Promise<ValidLink> {
  if (typeof token !== 'string' || token === '') throw errors.linkInvalid();
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT i.kind, u.username FROM invites i LEFT JOIN users u ON u.id = i.user_id
       WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?`,
    )
    .bind(tokenHash, new Date().toISOString())
    .first<{ kind: LinkKind; username: string | null }>();
  if (!row || (kind && row.kind !== kind)) throw errors.linkInvalid();
  return { tokenHash, kind: row.kind, username: row.username };
}
