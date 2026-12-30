/** How long an unlocked failed-login count is kept after its last change. */
const ATTEMPT_MILLISECONDS = 24 * 60 * 60 * 1000;

/** Removes rows that no longer have any effect, and failed-login counts older than a day. */
export async function deleteOldRows(db: D1Database): Promise<void> {
  const now = new Date();
  const time = now.toISOString();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(time),
    db.prepare('DELETE FROM invites WHERE expires_at <= ?').bind(time),
    db
      .prepare(
        `DELETE FROM login_attempts
         WHERE locked_until <= ?1 OR (locked_until IS NULL AND (updated_at IS NULL OR updated_at <= ?2))`,
      )
      .bind(time, new Date(now.getTime() - ATTEMPT_MILLISECONDS).toISOString()),
    db.prepare('DELETE FROM ip_limits WHERE window_ends_at <= ?').bind(time),
  ]);
}
