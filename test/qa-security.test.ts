// QA checks added by qa-backend (step 4): cases the builder's tests did not cover.
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { account, call, count, get, inviteToken, ORIGIN, past, post, registerMember, resetToken, setupAdmin } from './helpers';

const wrong = (username: string) => post('/api/login', { username, password: 'wrong-password' });

describe('QA: origin and body limits', () => {
  it.each(['PUT', 'PATCH', 'DELETE'])('%s without or with a foreign origin is 403', async (method) => {
    for (const origin of [null, 'https://evil.test']) {
      expect((await call(method, '/api/rides/1', { origin })).status).toBe(403);
    }
  });

  it('refuses an oversize streamed body that has no Content-Length', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(4096));
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent++ < 8) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const response = await (exports as unknown as { default: Fetcher }).default.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
      body,
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe('Masyadong malaki ang ipinadala.');
  });
});

describe('QA: check order and input', () => {
  it('answers 401 then 403 before validating an admin request', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'ben');
    expect((await call('POST', '/api/admin/invites', { raw: '{bad' })).status).toBe(401);
    expect((await call('POST', '/api/admin/invites', { raw: '{bad', cookie: member.cookie })).status).toBe(403);
  });

  it('rejects a username with a trailing newline or non-ASCII letters', async () => {
    const admin = await setupAdmin();
    const token = await inviteToken(admin.cookie);
    for (const username of ['ben\n', 'bén', ' ben']) {
      expect((await post('/api/register', account(username, { token }))).status).toBe(400);
    }
    expect(await count('users')).toBe(1);
  });

  it('keeps the second invite usable when two people race for one username', async () => {
    const admin = await setupAdmin();
    const tokens = [await inviteToken(admin.cookie), await inviteToken(admin.cookie)];
    const responses = await Promise.all(tokens.map((token) => post('/api/register', account('ben', { token }))));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = responses.findIndex((r) => r.status === 409);
    expect((await post('/api/register', account('carl', { token: tokens[loser] }))).status).toBe(200);
  });

  it('refuses expired reset links after supersede and leaves the password alone', async () => {
    const admin = await setupAdmin();
    const token = await resetToken(admin.cookie, admin.id);
    await env.DB.prepare('UPDATE invites SET expires_at = ?').bind(past()).run();
    expect((await post('/api/reset', { token, password: 'brand-new-pass' })).status).toBe(410);
    expect((await get('/api/me', { cookie: admin.cookie })).status).toBe(200);
    expect((await post('/api/login', { username: 'admin', password: 'password-123' })).status).toBe(200);
  });
});

describe('QA: lockout cannot be cleared by someone else', () => {
  it('a failed register or a setup for a locked username leaves the lock', async () => {
    const admin = await setupAdmin();
    for (let i = 0; i < 5; i++) await wrong('admin');
    const token = await inviteToken(admin.cookie);
    expect((await post('/api/register', account('ADMIN', { token }))).status).toBe(409);
    expect((await wrong('admin')).status).toBe(429);
  });
});

describe('QA-1 re-check over HTTP', () => {
  it('two registers on one invite cannot clear the lock on an existing name', async () => {
    const admin = await setupAdmin();
    for (let i = 0; i < 5; i++) await post('/api/login', { username: 'admin', password: 'wrong-password' });
    const token = await inviteToken(admin.cookie);
    const [, second] = await Promise.all([
      post('/api/register', account('newbie', { token })),
      post('/api/register', account('admin', { token })),
    ]);
    expect(second.status).not.toBe(200);
    expect((await post('/api/login', { username: 'admin', password: 'wrong-password' })).status).toBe(429);
  });
});
