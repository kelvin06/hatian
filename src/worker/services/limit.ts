import { sha256Hex } from '../crypto';
import { errors } from '../errors';

const MAX_REQUESTS = 20;
const WINDOW_MILLISECONDS = 10 * 60 * 1000;

/** The eight 16-bit groups of an IPv6 address, or null if the text is not one. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  // A trailing dotted IPv4 (::ffff:1.2.3.4) stands for the last two groups.
  const dotted = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    if (Math.max(a, b, c, d) > 255) return null;
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const [head, tail] = halves.map((half) => (half === '' ? [] : half.split(':')));
  const zeros = 8 - head!.length - (tail?.length ?? 0);
  if (tail === undefined ? zeros !== 0 : zeros < 1) return null;
  const groups = [...head!, ...Array<string>(zeros).fill('0'), ...(tail ?? [])];
  return groups.every((group) => /^[0-9a-f]{1,4}$/.test(group)) ? groups.map((group) => parseInt(group, 16)) : null;
}

/**
 * What one counter covers: an IPv4 address, or the /64 block of an IPv6 address, because one device
 * can move within its block. An IPv4-mapped IPv6 address counts as that IPv4 address. Text that is
 * not an address is its own key.
 */
export function clientKey(address: string): string {
  const text = address.trim().toLowerCase();
  const groups = text.includes(':') ? ipv6Groups(text) : null;
  if (!groups) return text;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [high, low] = [groups[6]!, groups[7]!];
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/**
 * Counts a request in one statement, so parallel requests cannot pass more than MAX_REQUESTS in a
 * window. The window starts with the first request. Over the limit nothing is written, so blocked
 * requests do not extend it.
 */
export async function countRequest(db: D1Database, address: string): Promise<void> {
  const now = new Date();
  const row = await db
    .prepare(
      `INSERT INTO ip_limits (key_hash, hits, window_ends_at) VALUES (?1, 1, ?3)
       ON CONFLICT (key_hash) DO UPDATE SET
         hits = CASE WHEN window_ends_at <= ?2 THEN 1 ELSE hits + 1 END,
         window_ends_at = CASE WHEN window_ends_at <= ?2 THEN ?3 ELSE window_ends_at END
         WHERE window_ends_at <= ?2 OR hits < ?4
       RETURNING hits`,
    )
    .bind(
      await sha256Hex(clientKey(address)),
      now.toISOString(),
      new Date(now.getTime() + WINDOW_MILLISECONDS).toISOString(),
      MAX_REQUESTS,
    )
    .first();
  if (!row) throw errors.rateLimited();
}
