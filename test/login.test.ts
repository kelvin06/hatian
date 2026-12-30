import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PBKDF2_ITERATIONS } from '../src/worker/crypto';
import { count, get, past, PASSWORD, post, registerMember, setupAdmin } from './helpers';

const logIn = (username: string, password = PASSWORD) => post('/api/login', { username, password });
const wrong = (username: string) => logIn(username, 'wrong-password');
const BAD = { error: { code: 'bad_credentials', message: 'Mali ang username o password.' } };
const LOCKED = { error: { code: 'locked', message: 'Masyadong maraming tries. Try ulit after 15 minutes.' } };

describe('login, logout, me', () => {
  it('logs in with any letter case', async () => {
    const admin = await setupAdmin('Admin');
    const response = await logIn('aDMIN');
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ id: admin.id, username: 'Admin', displayName: 'Test Admin', isAdmin: true });
  });

  it('answers wrong password and unknown user the same way', async () => {
    await setupAdmin();
    for (const response of [await wrong('admin'), await wrong('nobody')]) {
      expect(response.status).toBe(401);
      expect(response.json).toEqual(BAD);
      expect(response.setCookie).toBeNull();
    }
  });

  it.each([{}, { username: 'admin' }, { username: 5, password: PASSWORD }, { username: 'a'.repeat(101), password: 'x' }])(
    'rejects %j with 400',
    async (body) => {
      expect((await post('/api/login', body)).status).toBe(400);
    },
  );

  it('sets the session cookie flags and logout ends only that session', async () => {
    await setupAdmin();
    const first = await logIn('admin');
    const second = await logIn('admin');
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) {
      expect(first.setCookie).toContain(flag);
    }
    const out = await post('/api/logout', undefined, { cookie: first.cookie });
    expect(out.status).toBe(204);
    expect(out.setCookie).toContain('Max-Age=0');
    expect((await get('/api/me', { cookie: first.cookie })).status).toBe(401);
    expect((await get('/api/me', { cookie: second.cookie })).status).toBe(200);
  });

  it('requires a valid, unexpired session', async () => {
    const admin = await setupAdmin();
    expect((await get('/api/me')).json.error.code).toBe('unauthorized');
    expect((await get('/api/me', { cookie: 'hatian_session=forged' })).status).toBe(401);
    expect((await post('/api/logout')).status).toBe(401);
    await env.DB.prepare('UPDATE sessions SET expires_at = ?').bind(past()).run();
    expect((await get('/api/me', { cookie: admin.cookie })).status).toBe(401);
    expect((await get('/api/users', { cookie: admin.cookie })).status).toBe(401);
  });

  it('stores a salted PBKDF2 hash with its iteration count, and verifies with the stored count', async () => {
    const admin = await setupAdmin();
    await registerMember(admin.cookie, 'ben');
    const { results } = await env.DB.prepare('SELECT * FROM users ORDER BY id').all<Record<string, string | number>>();
    expect(results.map((u) => u.password_iterations)).toEqual([PBKDF2_ITERATIONS, PBKDF2_ITERATIONS]);
    expect(results[0]!.password_salt).not.toBe(results[1]!.password_salt);
    expect(results[0]!.password_hash).not.toBe(results[1]!.password_hash);
    await env.DB.prepare('UPDATE users SET password_iterations = 1000 WHERE id = ?').bind(admin.id).run();
    expect((await logIn('admin')).status).toBe(401);
  });
});

describe('users', () => {
  it('lists id, username and display name only, to logged-in users', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'ben');
    expect((await get('/api/users')).status).toBe(401);
    expect((await get('/api/users', { cookie: member.cookie })).json).toEqual([
      { id: admin.id, username: 'admin', displayName: 'Test admin' },
      { id: member.id, username: 'ben', displayName: 'Test ben' },
    ]);
  });
});

describe.each(['admin', 'nobody'])('lockout for %s (known or unknown alike)', (name) => {
  it('locks after 5 failures, in any letter case, without locking others', async () => {
    const admin = await setupAdmin();
    await registerMember(admin.cookie, 'ben');
    for (const variant of [name, name.toUpperCase(), name, name.toUpperCase(), name]) {
      const response = await wrong(variant);
      expect(response.status).toBe(401);
      expect(response.json).toEqual(BAD);
    }
    for (const response of [await wrong(name), await logIn(name)]) {
      expect(response.status).toBe(429);
      expect(response.json).toEqual(LOCKED);
    }
    expect((await logIn('ben')).status).toBe(200);
  });

  it('starts a new count once the lock expires', async () => {
    await setupAdmin();
    for (let i = 0; i < 6; i++) await wrong(name);
    await env.DB.prepare('UPDATE login_attempts SET locked_until = ?').bind(past()).run();
    for (let i = 0; i < 5; i++) expect((await wrong(name)).status).toBe(401);
    expect((await wrong(name)).status).toBe(429);
  });
});

describe('lockout counting', () => {
  it('does not extend the lock on further tries', async () => {
    const until = () => env.DB.prepare('SELECT locked_until AS u FROM login_attempts').first<{ u: string }>();
    for (let i = 0; i < 5; i++) await wrong('nobody');
    const first = await until();
    await wrong('nobody');
    expect(await until()).toEqual(first);
  });

  it('is cleared by a successful login, including the 5th try', async () => {
    await setupAdmin();
    for (let i = 0; i < 4; i++) await wrong('admin');
    expect((await logIn('admin')).status).toBe(200);
    expect(await count('login_attempts')).toBe(0);
    for (let i = 0; i < 4; i++) expect((await wrong('admin')).status).toBe(401);
  });

  it('lets no more than 5 of many parallel guesses be checked', async () => {
    await setupAdmin();
    const statuses = (await Promise.all(Array.from({ length: 20 }, () => wrong('admin')))).map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
    expect((await logIn('admin')).status).toBe(429);
  });
});
