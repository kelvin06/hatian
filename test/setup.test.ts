import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/worker';
import { account, count, get, ORIGIN, post, SETUP_TOKEN, setupAdmin, tokenFrom } from './helpers';

describe('status and setup', () => {
  it('reports setup as available only while there are no users', async () => {
    expect((await get('/api/status')).json).toEqual({ setupAvailable: true });
    await setupAdmin();
    expect((await get('/api/status')).json).toEqual({ setupAvailable: false });
  });

  it('creates the admin and logs them in', async () => {
    const response = await setupAdmin('Boss');
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ id: response.id, username: 'Boss', displayName: 'Test Boss', isAdmin: true });
    expect((await get('/api/me', { cookie: response.cookie })).json).toEqual(response.json);
  });

  it('refuses a wrong token, before and after setup', async () => {
    const bad = account('admin', { setupToken: 'nope' });
    const before = await post('/api/setup', bad);
    expect(before.status).toBe(403);
    expect(before.json.error).toEqual({ code: 'bad_token', message: 'That setup key is not correct.' });
    expect(await count('users')).toBe(0);
    await setupAdmin();
    expect((await post('/api/setup', bad)).status).toBe(403);
    const again = await post('/api/setup', account('second', { setupToken: SETUP_TOKEN }));
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe('setup_done');
  });

  it('validates the account fields', async () => {
    const response = await post('/api/setup', { setupToken: SETUP_TOKEN, username: 'a b', displayName: ' ', password: 'short' });
    expect(response.status).toBe(400);
    expect(response.json.error.code).toBe('validation');
    expect(response.json.error.fields).toEqual({
      username: 'Username: 3-30 letters, numbers, _ or .',
      displayName: 'Display name: 1-40 characters.',
      password: 'Password must be at least 8 characters.',
    });
    expect(await count('users')).toBe(0);
  });

  it('creates exactly one admin from parallel requests', async () => {
    const responses = await Promise.all(
      ['aaa', 'bbb', 'ccc', 'ddd', 'eee'].map((name) => post('/api/setup', account(name, { setupToken: SETUP_TOKEN }))),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await count('users')).toBe(1);
    expect(await count('sessions')).toBe(1);
  });

  it.each([undefined, ''])('fails closed when SETUP_TOKEN is %j', async (configured) => {
    for (const path of ['/api/setup', '/api/admin/recover']) {
      for (const setupToken of ['', 'undefined', undefined, SETUP_TOKEN]) {
        const response = await app.request(
          ORIGIN + path,
          { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify(account('admin', { setupToken })) },
          { DB: env.DB, SETUP_TOKEN: configured },
        );
        expect(response.status).toBe(403);
      }
    }
    expect(await count('users')).toBe(0);
  });
});

describe('admin recovery', () => {
  it('returns a reset link for the admin account', async () => {
    const admin = await setupAdmin();
    const response = await post('/api/admin/recover', { setupToken: SETUP_TOKEN });
    expect(response.status).toBe(200);
    expect(Object.keys(response.json).sort()).toEqual(['expiresAt', 'url']);
    expect(response.json.url.startsWith(`${ORIGIN}/reset#token=`)).toBe(true);
    const token = tokenFrom(response.json.url);
    expect((await post('/api/links/check', { token })).json).toEqual({ kind: 'reset', username: 'admin' });
    expect((await post('/api/reset', { token, password: 'brand-new-pass' })).status).toBe(204);
    expect((await get('/api/me', { cookie: admin.cookie })).status).toBe(401);
    expect((await post('/api/login', { username: 'admin', password: 'brand-new-pass' })).status).toBe(200);
  });

  it('refuses a wrong key and reports a missing admin', async () => {
    const none = await post('/api/admin/recover', { setupToken: SETUP_TOKEN });
    expect(none.status).toBe(404);
    await setupAdmin();
    const wrong = await post('/api/admin/recover', { setupToken: 'nope' });
    expect(wrong.status).toBe(403);
    expect(wrong.json.error.message).toBe('That setup key is not correct.');
    expect(await count('invites')).toBe(0);
  });
});
