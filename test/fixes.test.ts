// Regression tests for QA-1 to QA-3 (step 4).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import gitignore from '../.gitignore?raw';
import example from '../.dev.vars.example?raw';
import app from '../src/worker';
import { createFirstAdmin, registerWithInvite } from '../src/worker/services/accounts';
import { account, count, inviteToken, ORIGIN, PASSWORD, past, post, SETUP_TOKEN, setupAdmin } from './helpers';

const wrongLogin = (username: string) => post('/api/login', { username, password: 'wrong-password' });
const lock = async (username: string) => {
  for (let i = 0; i < 5; i++) await wrongLogin(username);
};
const newAccount = (username: string) => ({ username, displayName: 'Test', password: PASSWORD });

describe('QA-1: only a created account clears a lockout', () => {
  it('a register whose invite was consumed in between keeps the lock', async () => {
    await setupAdmin();
    await lock('admin');
    await expect(registerWithInvite(env.DB, 'consumed-link', newAccount('ADMIN'))).rejects.toMatchObject({ status: 410 });
    expect((await wrongLogin('admin')).status).toBe(429);
  });

  it('a setup that loses the race keeps the lock', async () => {
    await setupAdmin();
    await lock('admin');
    await expect(createFirstAdmin(env.DB, newAccount('admin'))).rejects.toMatchObject({ status: 409 });
    expect((await wrongLogin('admin')).status).toBe(429);
  });

  it('a successful register still clears a leftover lock on its own name', async () => {
    const admin = await setupAdmin();
    await lock('ben');
    const response = await post('/api/register', account('Ben', { token: await inviteToken(admin.cookie) }));
    expect(response.status).toBe(200);
    expect(await count('login_attempts')).toBe(0);
  });
});

describe('QA-2: secret files are ignored by git', () => {
  it('ignores .dev.vars variants and .env files, but not the example', () => {
    const rules = gitignore.split(/\r?\n/);
    expect(rules).toEqual(expect.arrayContaining(['.dev.vars', '.dev.vars.*', '.env*', '!.dev.vars.example']));
    expect(rules.indexOf('!.dev.vars.example')).toBeGreaterThan(rules.indexOf('.dev.vars.*'));
  });
});

const PATHS = ['/api/setup', '/api/admin/recover'];
const withKey = (path: string, setupToken: unknown) => post(path, account('admin', { setupToken }));
const configured = (path: string, token: string) =>
  app.request(
    ORIGIN + path,
    { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify(account('admin', { setupToken: token })) },
    { DB: env.DB, SETUP_TOKEN: token },
  );

describe('QA-3: setup key', () => {
  it('refuses a configured key shorter than 32 characters, even when it matches', async () => {
    for (const path of PATHS) {
      for (let i = 0; i < 6; i++) expect((await configured(path, 'k'.repeat(31))).status).toBe(403);
    }
    expect(await count('users')).toBe(0);
    expect(await count('login_attempts')).toBe(0);
    expect((await configured('/api/setup', 'k'.repeat(32))).status).toBe(200);
  });

  it('refuses the value in .dev.vars.example', async () => {
    const value = /^SETUP_TOKEN="(.*)"/m.exec(example)![1]!;
    expect((await configured('/api/setup', value)).status).toBe(403);
  });

  it('locks setup and recover together after 5 wrong keys in a row', async () => {
    for (let i = 0; i < 5; i++) expect((await withKey(PATHS[i % 2]!, 'nope')).status).toBe(403);
    for (const path of PATHS) {
      const response = await withKey(path, SETUP_TOKEN);
      expect(response.status).toBe(429);
      expect(response.json.error.code).toBe('locked');
    }
    expect(await count('users')).toBe(0);
    await env.DB.prepare('UPDATE login_attempts SET locked_until = ?').bind(past()).run();
    expect((await withKey('/api/setup', SETUP_TOKEN)).status).toBe(200);
  });

  it('starts a new count after a correct key', async () => {
    await setupAdmin();
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) expect((await withKey('/api/admin/recover', 'nope')).status).toBe(403);
      expect((await withKey('/api/admin/recover', SETUP_TOKEN)).status).toBe(200);
    }
  });

  it('counts parallel guesses', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => withKey('/api/admin/recover', 'nope')));
    expect(responses.map((r) => r.status).sort()).toEqual([403, 403, 403, 403, 403, 429, 429, 429]);
  });

  it('cannot be locked through the login route', async () => {
    for (let i = 0; i < 6; i++) expect((await wrongLogin('')).status).toBe(400);
    expect((await withKey('/api/setup', SETUP_TOKEN)).status).toBe(200);
  });
});
