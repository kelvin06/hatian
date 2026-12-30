import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/worker';
import { account, call, count, get, ORIGIN, post, registerMember, SETUP_TOKEN, setupAdmin } from './helpers';

const STATE_CHANGING = ['setup', 'register', 'reset', 'login', 'logout', 'links/check', 'admin/invites', 'admin/recover'];

describe('Origin check', () => {
  it.each([null, 'null', 'https://evil.test', 'https://hatian.test.evil.test', 'http://hatian.test', 'https://hatian.test:8443'])(
    'refuses origin %j on every state-changing route, with no side effect',
    async (origin) => {
      const admin = await setupAdmin();
      const body = { ...account('ben'), kind: 'invite', setupToken: SETUP_TOKEN, username: 'admin' };
      for (const route of STATE_CHANGING) {
        const response = await post(`/api/${route}`, body, { origin, cookie: admin.cookie });
        expect(response.status, route).toBe(403);
        expect(response.json.error.code).toBe('forbidden');
      }
      expect(await count('invites')).toBe(0);
      expect(await count('login_attempts')).toBe(0);
      expect(await count('sessions')).toBe(1);
    },
  );
});

describe('input handling and errors', () => {
  it.each(['{not json', '[]', 'null', '"text"', ''])('answers body %j with 400', async (raw) => {
    const response = await call('POST', '/api/login', { raw });
    expect(response.status).toBe(400);
    expect(response.json.error.code).toBe('validation');
  });

  it('rejects a huge body', async () => {
    const response = await post('/api/login', { username: 'admin', password: 'x'.repeat(20_000) });
    expect(response.status).toBe(400);
    expect(response.json.error.message).toBe('Masyadong malaki ang ipinadala.');
  });

  it('treats SQL metacharacters as plain text', async () => {
    const admin = await setupAdmin();
    const name = "' OR 1=1; DROP TABLE users;--";
    expect((await post('/api/login', { username: name, password: name })).status).toBe(401);
    expect((await post('/api/links/check', { token: name })).status).toBe(410);
    const token = (await post('/api/admin/invites', { kind: 'invite' }, { cookie: admin.cookie })).json.url.split('=')[1];
    const response = await post('/api/register', account('ben', { token, displayName: name, password: name }));
    expect(response.json.displayName).toBe(name);
    expect(await count('users')).toBe(2);
  });

  it('answers unknown API paths with a JSON 404 and marks responses no-store', async () => {
    for (const path of ['/api', '/api/nope', '/api/rides/1/nope']) {
      const response = await get(path);
      expect(response.status).toBe(404);
      expect(response.json.error.code).toBe('not_found');
    }
    expect((await get('/api/status')).headers.get('Cache-Control')).toBe('no-store');
    expect((await get('/api/me')).headers.get('Cache-Control')).toBe('no-store');
  });

  it('hides internal errors', async () => {
    const DB = { prepare: () => { throw new Error('D1_ERROR: secret detail'); } } as unknown as D1Database;
    const response = await app.request(`${ORIGIN}/api/status`, {}, { DB, SETUP_TOKEN: env.SETUP_TOKEN });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: { code: 'server_error', message: 'Something went wrong. Try again.' } });
  });

  it('never returns password data', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'ben');
    const login = await post('/api/login', { username: 'ben', password: 'password-123' });
    const users = await get('/api/users', { cookie: member.cookie });
    expect(JSON.stringify([admin.json, member.json, login.json, users.json])).not.toMatch(/hash|salt|iterations|token/i);
  });
});
