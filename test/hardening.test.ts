/** Security headers, the per-address limit and the removal of old rows. */
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import staticHeaders from '../public/_headers?raw';
import { sha256Hex } from '../src/worker/crypto';
import { SECURITY_HEADERS } from '../src/worker/security-headers';
import { clientKey } from '../src/worker/services/limit';
import {
  account, call, count, get, inviteToken, past, PASSWORD, post, registerMember, resetToken, SETUP_TOKEN, setupAdmin,
  tokenFrom,
} from './helpers';

const IP = '203.0.113.7';
const ROUTES = ['/api/login', '/api/setup', '/api/admin/recover'];
const MESSAGE = 'Masyadong maraming tries. Try ulit after 10 minutes.';

const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const future = () => new Date(Date.now() + 60_000).toISOString();
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

/** A body that is not JSON is refused before any hashing or setup-key check, and still counts. */
const hit = (ip: string | undefined, path = '/api/login') => call('POST', path, { raw: '{', ip });
async function hits(times: number, ip: string, path = '/api/login') {
  const statuses = [];
  for (let i = 0; i < times; i += 1) statuses.push((await hit(ip, path)).status);
  return statuses;
}
const endWindows = () => run('UPDATE ip_limits SET window_ends_at = ?', past());

describe('per-address limit', () => {
  it.each(ROUTES)('allows 20 requests to %s and blocks the 21st', async (path) => {
    expect(await hits(20, IP, path)).not.toContain(429);
    const blocked = await hit(IP, path);
    expect([blocked.status, blocked.json.error]).toEqual([429, { code: 'rate_limited', message: MESSAGE }]);
  });

  it('shares one counter across the three routes, counting successes and refusals', async () => {
    const admin = await setupAdmin();
    const good = () => post('/api/login', { username: 'admin', password: PASSWORD }, { ip: IP });
    expect((await good()).status).toBe(200);
    expect((await post('/api/setup', account('other', { setupToken: SETUP_TOKEN }), { ip: IP })).status).toBe(409);
    expect((await post('/api/admin/recover', { setupToken: 'wrong' }, { ip: IP })).status).toBe(403);
    expect((await post('/api/admin/recover', { setupToken: SETUP_TOKEN }, { ip: IP })).status).toBe(200);
    expect((await call('POST', '/api/login', { raw: '{', ip: IP })).status).toBe(400);
    expect((await call('POST', '/api/login', { raw: 'x'.repeat(20_000), ip: IP })).status).toBe(400);
    expect(await hits(14, IP)).not.toContain(429);
    for (const response of [await good(), await hit(IP, '/api/setup'), await hit(IP, '/api/admin/recover')]) {
      expect(response.json.error.code).toBe('rate_limited');
    }
    // Other addresses, and routes without the limit, are unaffected.
    expect((await post('/api/login', { username: 'admin', password: PASSWORD }, { ip: '203.0.113.8' })).status).toBe(200);
    expect((await get('/api/me', { cookie: admin.cookie, ip: IP })).status).toBe(200);
    expect((await hit(IP, '/api/register')).status).not.toBe(429);
    expect((await hit(IP, '/api/reset')).status).not.toBe(429);
  });

  it('starts again in a new window, which blocked requests do not extend', async () => {
    await hits(20, IP);
    const [row] = await all('SELECT * FROM ip_limits');
    expect(Math.abs(Date.parse(row!.window_ends_at as string) - Date.now() - 10 * 60_000)).toBeLessThan(30_000);
    expect((await hit(IP)).status).toBe(429);
    expect(await all('SELECT * FROM ip_limits')).toEqual([row]);
    await endWindows();
    expect(await hits(20, IP)).not.toContain(429);
    expect((await hit(IP)).status).toBe(429);
  });

  it('lets at most 20 of 25 parallel requests through', async () => {
    const responses = await Promise.all(Array.from({ length: 25 }, () => hit(IP)));
    expect(responses.filter((r) => r.status === 429)).toHaveLength(5);
    expect(await all('SELECT hits FROM ip_limits')).toEqual([{ hits: 20 }]);
  });

  it('does nothing else for a blocked request', async () => {
    await setupAdmin();
    await hits(20, IP);
    await run("INSERT INTO login_attempts (username, failures, updated_at) VALUES ('admin', 2, ?)", ago(1));
    await run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('old', 1, ?)", past());
    const state = async () => [
      await all('SELECT * FROM ip_limits'),
      await all('SELECT * FROM login_attempts'),
      await all('SELECT * FROM sessions'),
    ];
    const before = await state();
    expect((await post('/api/login', { username: 'admin', password: 'wrong-password' }, { ip: IP })).status).toBe(429);
    expect((await post('/api/admin/recover', { setupToken: 'wrong' }, { ip: IP })).status).toBe(429);
    expect(await state()).toEqual(before);
  });

  it('counts only after the Origin check', async () => {
    const response = await post('/api/login', {}, { ip: IP, origin: 'https://evil.test' });
    expect(response.status).toBe(403);
    expect(await count('ip_limits')).toBe(0);
  });

  it('cannot be skipped by writing the path differently', async () => {
    await hits(20, IP);
    for (const path of ['/api/%6Cogin', '/api/login?x=1', '/api/login/', '/api//login', '/api/LOGIN']) {
      expect([path, [404, 429].includes((await hit(IP, path)).status)]).toEqual([path, true]);
    }
  });

  it('stores a hash of the address, and does not limit a request without one', async () => {
    await hit(IP);
    expect(await all('SELECT key_hash FROM ip_limits')).toEqual([{ key_hash: await sha256Hex(IP) }]);
    for (let i = 0; i < 25; i += 1) expect((await hit(undefined)).status).toBe(400);
    expect(await count('ip_limits')).toBe(1);
  });

  it('keys IPv6 on the /64 block and IPv4-mapped addresses as IPv4', () => {
    for (const same of [
      '2001:db8:0:1::5',
      '2001:0DB8:0000:0001:ffff:ffff:ffff:ffff',
      '2001:db8::1:0:0:0:9',
      '2001:db8:0:1:0:0:192.0.2.1',
    ]) {
      expect([same, clientKey(same)]).toEqual([same, '2001:db8:0:1::/64']);
    }
    expect(clientKey('2001:db8:0:2::5')).toBe('2001:db8:0:2::/64');
    expect(clientKey('2001:db8::')).toBe('2001:db8:0:0::/64');
    expect(clientKey('::1')).toBe('0:0:0:0::/64');
    for (const mapped of ['::ffff:192.0.2.1', '::FFFF:c000:201', '0:0:0:0:0:ffff:192.0.2.1']) {
      expect([mapped, clientKey(mapped)]).toEqual([mapped, '192.0.2.1']);
    }
    expect(clientKey('::ffff:192.0.2.2')).toBe('192.0.2.2');
    expect(clientKey('192.0.2.1')).toBe('192.0.2.1');
    for (const odd of ['', 'junk', ':::', '1::2::3', '1:2:3', '1:2:3:4:5:6:7:8:9', '::ffff:999.0.0.1', 'g::1']) {
      expect(clientKey(odd)).toBe(odd);
    }
  });

  it('shares a counter within a /64 and limits odd header values without failing', async () => {
    await hits(20, '2001:db8:0:1::5');
    expect((await hit('2001:DB8:0000:0001:abcd::1')).status).toBe(429);
    expect((await hit('2001:db8:0:2::5')).status).toBe(400);
    for (const odd of ['', 'junk', '1::2::3', 'x'.repeat(2000)]) expect((await hit(odd)).status).toBe(400);
    await hits(20, '192.0.2.1');
    expect((await hit('::ffff:192.0.2.1')).status).toBe(429);
    expect((await hit('::ffff:192.0.2.2')).status).toBe(400);
  });
});

describe('removal of old rows', () => {
  const session = (token: string, expires: string) =>
    run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, 1, ?)', token, expires);
  const invite = (token: string, expires: string) =>
    run("INSERT INTO invites (token_hash, kind, created_by, expires_at) VALUES (?, 'invite', 1, ?)", token, expires);
  const reset_ = (token: string, expires: string) =>
    run("INSERT INTO invites (token_hash, kind, user_id, created_by, expires_at) VALUES (?, 'reset', 1, 1, ?)", token, expires);
  const attempt = (name: string, lockedUntil: string | null, updatedAt: string | null) =>
    run('INSERT INTO login_attempts (username, failures, locked_until, updated_at) VALUES (?, 3, ?, ?)', name, lockedUntil, updatedAt);
  const window_ = (key: string, ends: string) =>
    run('INSERT INTO ip_limits (key_hash, hits, window_ends_at) VALUES (?, 3, ?)', key, ends);
  const column = async (sql: string) => (await all(sql)).map((row) => Object.values(row)[0]).sort();

  it.each(ROUTES)('runs on %s and keeps what still has an effect', async (path) => {
    await setupAdmin();
    await run('DELETE FROM sessions');
    for (const [suffix, expires] of [['old', past()], ['live', future()]] as const) {
      await session(`session-${suffix}`, expires);
      await invite(`invite-${suffix}`, expires);
      await reset_(`reset-${suffix}`, expires);
      await window_(`window-${suffix}`, expires);
    }
    await attempt('lock-expired', past(), ago(0));
    await attempt('lock-active', future(), ago(48));
    await attempt('lock-active-untimed', future(), null);
    await attempt('count-recent', null, ago(23));
    await attempt('count-stale', null, ago(25));
    await attempt('count-untimed', null, null);

    await call('POST', path, { raw: '{' });

    expect(await column('SELECT token_hash FROM sessions')).toEqual(['session-live']);
    expect(await column('SELECT token_hash FROM invites')).toEqual(['invite-live', 'reset-live']);
    expect(await column('SELECT key_hash FROM ip_limits')).toEqual(['window-live']);
    expect(await column('SELECT username FROM login_attempts')).toEqual(['count-recent', 'lock-active', 'lock-active-untimed']);
  });

  it('keeps the count of a name that is still being guessed', async () => {
    await setupAdmin();
    const wrong = () => post('/api/login', { username: 'admin', password: 'wrong-password' });
    const updatedAt = async () => (await all('SELECT updated_at FROM login_attempts'))[0]!.updated_at as string;
    expect((await wrong()).status).toBe(401);
    expect(Date.now() - Date.parse(await updatedAt())).toBeLessThan(30_000);
    for (let i = 0; i < 4; i += 1) {
      // Almost a day since the last try: cleanup on this request must still keep the count.
      await run('UPDATE login_attempts SET updated_at = ?', ago(23));
      expect((await wrong()).status).toBe(401);
      expect(Date.now() - Date.parse(await updatedAt())).toBeLessThan(30_000);
    }
    expect((await wrong()).json.error.code).toBe('locked');
  });

  it('logs a failure and lets the request through', async () => {
    await setupAdmin();
    const member = await registerMember((await post('/api/login', { username: 'admin', password: PASSWORD })).cookie, 'member');
    await run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('old', ?, ?)", member.id, past());
    await run("CREATE TRIGGER fail_cleanup BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await post('/api/login', { username: 'admin', password: PASSWORD }, { ip: IP })).status).toBe(200);
      expect(log).toHaveBeenCalledWith('Cleanup failed:', expect.stringContaining('boom'));
    } finally {
      log.mockRestore();
    }
  });
});

describe('security headers', () => {
  const expected = Object.entries(SECURITY_HEADERS);
  const check = (response: { status: number; headers: Headers }, status: number) => {
    expect(response.status).toBe(status);
    for (const [name, value] of expected) expect([status, name, response.headers.get(name)]).toEqual([status, name, value]);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  };

  it('are on successful and failed API responses', async () => {
    const admin = await setupAdmin();
    check(await get('/api/status'), 200);
    check(await post('/api/login', {}), 400);
    check(await post('/api/login', {}, { origin: null }), 403);
    check(await get('/api/nothing'), 404);
    await hits(20, IP);
    check(await hit(IP), 429);
    const token = await resetToken(admin.cookie, admin.id);
    check(await post('/api/reset', { token, password: 'new-password-1' }), 204);
    await run('DROP TABLE expense_shares');
    await run('DROP TABLE login_attempts');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      check(await post('/api/login', { username: 'admin', password: PASSWORD }), 500);
    } finally {
      log.mockRestore();
    }
  });

  it('have the same values for the static files', () => {
    const lines = staticHeaders.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
    const service = lines.indexOf('/sw.js');
    expect(lines.slice(0, service)).toEqual(['/*', ...expected.map(([name, value]) => `  ${name}: ${value}`)]);
    // The only other rule is about caching the service worker: it changes no security header.
    expect(lines.slice(service)).toEqual(['/sw.js', '  Cache-Control: no-cache']);
  });
});

describe('migration 0003', () => {
  it('keeps the data of a database made with 0001 and 0002', async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, 2));
    await run(
      `INSERT INTO users (username, display_name, password_hash, password_salt, password_iterations, created_at)
       VALUES ('alpha', 'Test', 'h', 's', 1, ?)`,
      past(),
    );
    await run("INSERT INTO login_attempts (username, failures, locked_until) VALUES ('alpha', 3, NULL)");
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await count('users')).toBe(1);
    expect(await all('SELECT * FROM login_attempts')).toEqual([
      { username: 'alpha', failures: 3, locked_until: null, updated_at: null },
    ]);
    expect(await count('ip_limits')).toBe(0);
  });
});

// Links made by the app are still usable after a cleanup run.
describe('cleanup and real links', () => {
  it('leaves a fresh invite usable', async () => {
    const admin = await setupAdmin();
    const token = await inviteToken(admin.cookie);
    await post('/api/login', {});
    expect((await post('/api/register', account('rider', { token }))).status).toBe(200);
    const recovered = await post('/api/admin/recover', { setupToken: SETUP_TOKEN });
    expect((await post('/api/links/check', { token: tokenFrom(recovered.json.url) })).status).toBe(200);
  });
});
