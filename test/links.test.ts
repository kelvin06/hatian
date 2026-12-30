import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  account,
  count,
  get,
  inviteToken,
  ORIGIN,
  past,
  post,
  registerMember,
  resetToken,
  setupAdmin,
  tokenFrom,
} from './helpers';

const INVALID = {
  error: { code: 'link_invalid', message: 'This link is no longer valid. Ask the admin for a new one.' },
};

const expire = () => env.DB.prepare('UPDATE invites SET expires_at = ?').bind(past()).run();

describe('admin/invites', () => {
  it('is for logged-in admins only', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'member');
    expect((await post('/api/admin/invites', { kind: 'invite' })).status).toBe(401);
    const denied = await post('/api/admin/invites', { kind: 'invite' }, { cookie: member.cookie });
    expect(denied.status).toBe(403);
    expect(denied.json.error.code).toBe('forbidden');
  });

  it('returns a link that expires in 7 days', async () => {
    const admin = await setupAdmin();
    const response = await post('/api/admin/invites', { kind: 'invite' }, { cookie: admin.cookie });
    expect(response.status).toBe(200);
    expect(response.json.url).toMatch(new RegExp(`^${ORIGIN}/register#token=[A-Za-z0-9_-]{43}$`));
    const days = (Date.parse(response.json.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
  });

  it.each([
    [{ kind: 'reset' }, 400],
    [{ kind: 'invite', userId: 1 }, 400],
    [{ kind: 'reset', userId: '1' }, 400],
    [{ kind: 'reset', userId: 999 }, 404],
    [{ kind: 'other' }, 400],
    [{}, 400],
  ])('rejects %j with %i', async (body, status) => {
    const admin = await setupAdmin();
    expect((await post('/api/admin/invites', body, { cookie: admin.cookie })).status).toBe(status);
    expect(await count('invites')).toBe(0);
  });
});

describe('register', () => {
  it('creates a non-admin account, logs in and uses up the link', async () => {
    const admin = await setupAdmin();
    const token = await inviteToken(admin.cookie);
    const response = await post('/api/register', account('ben', { token, isAdmin: true, id: 500 }));
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ id: admin.id + 1, username: 'ben', displayName: 'Test ben', isAdmin: false });
    expect((await get('/api/me', { cookie: response.cookie })).status).toBe(200);
    const again = await post('/api/register', account('carl', { token }));
    expect(again.status).toBe(410);
    expect(again.json).toEqual(INVALID);
    expect(await count('users')).toBe(2);
  });

  it('keeps the link usable after a taken username or bad input', async () => {
    const admin = await setupAdmin('admin');
    const token = await inviteToken(admin.cookie);
    const taken = await post('/api/register', account('ADMIN', { token }));
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe('username_taken');
    expect((await post('/api/register', account('x', { token }))).status).toBe(400);
    expect((await post('/api/register', account('ben', { token }))).status).toBe(200);
  });

  it('accepts exactly one of two parallel uses', async () => {
    const admin = await setupAdmin();
    const token = await inviteToken(admin.cookie);
    const responses = await Promise.all(['ben', 'carl'].map((name) => post('/api/register', account(name, { token }))));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 410]);
    expect(await count('users')).toBe(2);
  });

  it.each([
    ['username', 'ab', 400],
    ['username', 'abc', 200],
    ['username', 'a'.repeat(30), 200],
    ['username', 'a'.repeat(31), 400],
    ['username', 'A_b.9', 200],
    ['username', 'ab-c', 400],
    ['displayName', '', 400],
    ['displayName', 'x', 200],
    ['displayName', 'x'.repeat(40), 200],
    ['displayName', 'x'.repeat(41), 400],
    ['password', 'p'.repeat(7), 400],
    ['password', 'p'.repeat(8), 200],
    ['password', 'p'.repeat(128), 200],
    ['password', 'p'.repeat(129), 400],
    ['password', 12345678, 400],
  ])('%s = %j gives %i', async (field, value, status) => {
    const admin = await setupAdmin();
    const token = await inviteToken(admin.cookie);
    const response = await post('/api/register', account('ben', { token, [field]: value }));
    expect(response.status).toBe(status);
  });
});

describe('reset', () => {
  it('changes the password, ends all sessions and clears the lockout', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'ben');
    const second = await post('/api/login', { username: 'ben', password: 'password-123' });
    for (let i = 0; i < 5; i++) await post('/api/login', { username: 'ben', password: 'wrong-password' });

    const token = await resetToken(admin.cookie, member.id);
    const response = await post('/api/reset', { token, password: 'brand-new-pass' });
    expect(response.status).toBe(204);
    expect(response.setCookie).toBeNull();
    expect((await get('/api/me', { cookie: member.cookie })).status).toBe(401);
    expect((await get('/api/me', { cookie: second.cookie })).status).toBe(401);
    expect((await get('/api/me', { cookie: admin.cookie })).status).toBe(200);
    expect((await post('/api/login', { username: 'ben', password: 'password-123' })).status).toBe(401);
    expect((await post('/api/login', { username: 'ben', password: 'brand-new-pass' })).status).toBe(200);
    expect((await post('/api/reset', { token, password: 'another-pass' })).status).toBe(410);
  });

  it('keeps the link usable after a bad password', async () => {
    const admin = await setupAdmin();
    const token = await resetToken(admin.cookie, admin.id);
    expect((await post('/api/reset', { token, password: 'short' })).status).toBe(400);
    expect((await post('/api/reset', { token, password: 'long-enough' })).status).toBe(204);
  });

  it('accepts exactly one of two parallel uses', async () => {
    const admin = await setupAdmin();
    const token = await resetToken(admin.cookie, admin.id);
    const passwords = ['first-password', 'second-password'];
    const responses = await Promise.all(passwords.map((password) => post('/api/reset', { token, password })));
    expect(responses.map((r) => r.status).sort()).toEqual([204, 410]);
    const winner = responses.findIndex((r) => r.status === 204);
    expect((await post('/api/login', { username: 'admin', password: passwords[winner] })).status).toBe(200);
    expect((await post('/api/login', { username: 'admin', password: passwords[1 - winner] })).status).toBe(401);
  });

  it('is replaced by a newer reset link for the same user only', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'ben');
    const invite = await inviteToken(admin.cookie);
    const other = await resetToken(admin.cookie, admin.id);
    const older = await resetToken(admin.cookie, member.id);
    const newer = await resetToken(admin.cookie, member.id);
    expect((await post('/api/links/check', { token: older })).status).toBe(410);
    for (const token of [newer, other, invite]) expect((await post('/api/links/check', { token })).status).toBe(200);
  });
});

describe('links/check and misuse', () => {
  it('describes a link without consuming it', async () => {
    const admin = await setupAdmin();
    const invite = await inviteToken(admin.cookie);
    for (let i = 0; i < 2; i++) expect((await post('/api/links/check', { token: invite })).json).toEqual({ kind: 'invite' });
    const reset = await resetToken(admin.cookie, admin.id);
    expect((await post('/api/links/check', { token: reset })).json).toEqual({ kind: 'reset', username: 'admin' });
  });

  it('rejects expired, unknown, missing and wrong-kind links', async () => {
    const admin = await setupAdmin();
    const invite = await inviteToken(admin.cookie);
    const reset = await resetToken(admin.cookie, admin.id);
    expect((await post('/api/reset', { token: invite, password: 'long-enough' })).json).toEqual(INVALID);
    expect((await post('/api/register', account('ben', { token: reset }))).json).toEqual(INVALID);
    for (const token of ['unknown', '', undefined, 5]) {
      expect((await post('/api/links/check', { token })).json).toEqual(INVALID);
    }
    await expire();
    for (const token of [invite, reset]) expect((await post('/api/links/check', { token })).status).toBe(410);
    expect((await post('/api/register', account('ben', { token: invite }))).status).toBe(410);
    expect((await post('/api/reset', { token: reset, password: 'long-enough' })).status).toBe(410);
    expect(await count('users')).toBe(1);
  });

  it('stores only token hashes', async () => {
    const admin = await setupAdmin();
    const response = await post('/api/admin/invites', { kind: 'invite' }, { cookie: admin.cookie });
    const sessionToken = admin.cookie.split('=')[1];
    const stored = await env.DB.prepare('SELECT token_hash FROM invites UNION ALL SELECT token_hash FROM sessions').all<{
      token_hash: string;
    }>();
    expect(stored.results).toHaveLength(2);
    for (const { token_hash } of stored.results) {
      expect(token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect([sessionToken, tokenFrom(response.json.url)]).not.toContain(token_hash);
    }
  });
});
