/** Step 8 QA: auth basics, exposure, input handling and known items, through HTTP. */
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  account, call, count, get, inviteToken, past, PASSWORD, post, registerMember, resetToken, SETUP_TOKEN, setupAdmin,
  tokenFrom,
} from './helpers';
import { as, expenseBody, makeUser, newClientId, snapshot } from './ride-helpers';

const login = (username: string, password = PASSWORD) => post('/api/login', { username, password });
const wrong = (username: string) => login(username, 'wrong-password');
const me = (cookie: string) => get('/api/me', { cookie });
const all = async (table: string) => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results;
const expireLocks = () => env.DB.prepare('UPDATE login_attempts SET locked_until = ? WHERE locked_until IS NOT NULL').bind(past()).run();

describe('auth basics', { timeout: 120_000 }, () => {
  it('A1 lockout: same message, 5 tries, unknown names and other case, success and expiry clear', async () => {
    const admin = await setupAdmin();
    await registerMember(admin.json && admin.cookie, 'Rider_One');
    for (const name of ['rider_one', 'ghost.user']) {
      const bodies = [];
      for (let i = 0; i < 5; i += 1) bodies.push(await wrong(i % 2 ? name.toUpperCase() : name));
      for (const r of bodies) {
        expect([r.status, r.json.error.code, r.json.error.message]).toEqual([401, 'bad_credentials', 'Mali ang username o password.']);
      }
      const locked = await login(name.toUpperCase());
      expect([locked.status, locked.json.error.message]).toEqual([429, 'Masyadong maraming tries. Try ulit after 15 minutes.']);
    }
    const until = (await all('login_attempts'))[0]!.locked_until as string;
    expect(Math.abs(Date.parse(until) - Date.now() - 15 * 60_000)).toBeLessThan(30_000);
    // A failed register (taken name) does not clear the lock.
    const token = await inviteToken(admin.cookie);
    expect((await post('/api/register', account('RIDER_ONE', { token }))).json.error.code).toBe('username_taken');
    expect((await login('rider_one')).status).toBe(429);
    await expireLocks();
    expect((await login('rider_one')).status).toBe(200);
    for (let i = 0; i < 4; i += 1) expect((await wrong('rider_one')).status).toBe(401);
    expect((await login('rider_one')).status).toBe(200);
    for (let i = 0; i < 4; i += 1) expect((await wrong('rider_one')).status).toBe(401);
    expect((await login('rider_one')).status).toBe(200);
  });

  it('A1 parallel guesses get at most 5 checks', async () => {
    await setupAdmin();
    const res = await Promise.all(Array.from({ length: 20 }, () => wrong('admin')));
    expect(res.filter((r) => r.status === 401).length).toBe(5);
    expect(res.filter((r) => r.status === 429).length).toBe(15);
  });

  it('A2 invite and reset links', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'member');
    expect((await post('/api/admin/invites', { kind: 'invite' })).status).toBe(401);
    expect((await post('/api/admin/invites', { kind: 'invite' }, { cookie: member.cookie })).status).toBe(403);
    expect((await post('/api/admin/invites', { kind: 'reset', userId: admin.id }, { cookie: member.cookie })).status).toBe(403);
    for (const body of [{ kind: 'reset' }, { kind: 'invite', userId: member.id }, { kind: 'admin' }, {}, { kind: 'reset', userId: '1' }]) {
      expect([body, (await post('/api/admin/invites', body, { cookie: admin.cookie })).status]).toEqual([body, 400]);
    }
    expect((await post('/api/admin/invites', { kind: 'reset', userId: 999 }, { cookie: admin.cookie })).status).toBe(404);

    const made = await post('/api/admin/invites', { kind: 'invite' }, { cookie: admin.cookie });
    expect(Math.abs(Date.parse(made.json.expiresAt) - Date.now() - 7 * 86_400_000)).toBeLessThan(30_000);
    const token = tokenFrom(made.json.url);
    expect(token.length).toBeGreaterThanOrEqual(43);
    const race = await Promise.all(['p1x', 'p2x', 'p3x'].map((n) => post('/api/register', account(n, { token }))));
    expect(race.map((r) => r.status).sort()).toEqual([200, 410, 410]);
    expect(await count('users')).toBe(3);

    const older = await resetToken(admin.cookie, member.id);
    const newer = await resetToken(admin.cookie, member.id);
    const gone = async (path: string, body: unknown) => {
      const r = await post(path, body);
      expect([path, r.status, r.json.error.code]).toEqual([path, 410, 'link_invalid']);
      expect(r.json.error.message).toBe('Hindi na valid ang link na ito. Humingi ng bago sa admin.');
    };
    await gone('/api/links/check', { token: older });
    await gone('/api/reset', { token: older, password: PASSWORD });
    await gone('/api/links/check', { token });
    await gone('/api/links/check', { token: 'nope' });
    await gone('/api/links/check', {});
    await gone('/api/register', account('zzz', { token: newer }));
    expect((await post('/api/links/check', { token: newer })).json).toEqual({ kind: 'reset', username: 'member' });
    const twice = await Promise.all(['new-password-1', 'new-password-2'].map((password) => post('/api/reset', { token: newer, password })));
    expect(twice.map((r) => r.status).sort()).toEqual([204, 410]);
    await gone('/api/links/check', { token: newer });

    const expiring = await inviteToken(admin.cookie);
    await env.DB.prepare('UPDATE invites SET expires_at = ? WHERE used_at IS NULL').bind(past()).run();
    await gone('/api/links/check', { token: expiring });
    await gone('/api/register', account('late', { token: expiring }));
  });

  it('A3 setup and recover', async () => {
    expect((await get('/api/status')).json).toEqual({ setupAvailable: true });
    expect((await post('/api/admin/recover', { setupToken: SETUP_TOKEN })).status).toBe(404);
    const bad = await post('/api/setup', account('admin', { setupToken: 'x'.repeat(40) }));
    expect([bad.status, bad.json.error.code, bad.json.error.message]).toEqual([403, 'bad_token', 'Mali ang setup key.']);
    expect(await count('users')).toBe(0);
    const admin = await setupAdmin();
    expect(admin.json.isAdmin).toBe(true);
    expect((await get('/api/status')).json).toEqual({ setupAvailable: false });
    const again = await post('/api/setup', account('second', { setupToken: SETUP_TOKEN }));
    expect([again.status, again.json.error.code]).toEqual([409, 'setup_done']);
    const link = await post('/api/admin/recover', { setupToken: SETUP_TOKEN });
    expect([link.status, Object.keys(link.json).sort()]).toEqual([200, ['expiresAt', 'url']]);
    expect((await post('/api/links/check', { token: tokenFrom(link.json.url) })).json).toEqual({ kind: 'reset', username: 'admin' });
    for (let i = 0; i < 5; i += 1) expect((await post('/api/admin/recover', { setupToken: 'bad' })).status).toBe(403);
    expect((await post('/api/admin/recover', { setupToken: SETUP_TOKEN })).status).toBe(429);
    expect((await post('/api/setup', account('second', { setupToken: SETUP_TOKEN }))).status).toBe(429);
    await expireLocks();
    expect((await post('/api/admin/recover', { setupToken: SETUP_TOKEN })).status).toBe(200);
  });

  it('A3 short or missing server key refuses everything', async () => {
    const original = env.SETUP_TOKEN;
    try {
      for (const key of [undefined, '', 'short', 'k'.repeat(31)]) {
        env.SETUP_TOKEN = key;
        const r = await post('/api/setup', account('admin', { setupToken: key }));
        expect([key, r.status]).toEqual([key, 403]);
      }
    } finally {
      env.SETUP_TOKEN = original;
    }
    expect(await count('users')).toBe(0);
  });

  it('A4 foreign, missing and look-alike Origin are refused on every state-changing route', async () => {
    const admin = await makeUser('admin', true);
    const other = await makeUser('other');
    const ride = (await as(admin, 'POST', '/api/rides', { clientId: newClientId(), name: 'r', date: '2026-01-01', payerId: admin.id, memberIds: [other.id] })).json.id;
    const expense = (await as(admin, 'POST', `/api/rides/${ride}/expenses`, expenseBody([admin.id]))).json.id;
    const routes: [string, string][] = [
      ['POST', '/api/setup'], ['POST', '/api/register'], ['POST', '/api/reset'], ['POST', '/api/links/check'],
      ['POST', '/api/login'], ['POST', '/api/logout'], ['POST', '/api/admin/invites'], ['POST', '/api/admin/recover'],
      ['POST', '/api/rides'], ['PATCH', `/api/rides/${ride}`], ['DELETE', `/api/rides/${ride}`],
      ['PUT', `/api/rides/${ride}/members`], ['POST', `/api/rides/${ride}/expenses`],
      ['PATCH', `/api/expenses/${expense}`], ['DELETE', `/api/expenses/${expense}`],
    ];
    const before = [await snapshot(), await all('sessions'), await all('invites'), await all('login_attempts')];
    for (const origin of [null, 'null', 'https://evil.test', 'https://hatian.test.evil.test', 'http://hatian.test', 'https://hatian.test:8443']) {
      for (const [method, path] of routes) {
        const r = await call(method, path, { origin, cookie: admin.cookie, body: { username: 'admin', password: 'x', kind: 'invite', name: 'z', status: 'closed', memberIds: [] } });
        expect([origin, method, path, r.status]).toEqual([origin, method, path, 403]);
      }
    }
    expect([await snapshot(), await all('sessions'), await all('invites'), await all('login_attempts')]).toEqual(before);
  });

  it('A5 cookie, hashed storage, logout, reset and expiry', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'member');
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=2592000', 'Path=/']) {
      expect(member.setCookie).toContain(flag);
    }
    const second = await login('member');
    const raw = member.cookie.split('=')[1]!;
    const invite = await inviteToken(admin.cookie);
    const stored = JSON.stringify([await all('sessions'), await all('invites'), await all('users')]);
    for (const secret of [raw, invite, PASSWORD, SETUP_TOKEN]) expect(stored).not.toContain(secret);
    const out = await post('/api/logout', undefined, { cookie: member.cookie });
    expect([out.status, out.setCookie?.includes('Max-Age=0')]).toEqual([204, true]);
    expect([(await me(member.cookie)).status, (await me(second.cookie)).status]).toEqual([401, 200]);
    const third = await login('member');
    const token = await resetToken(admin.cookie, member.id);
    expect((await post('/api/reset', { token, password: 'another-password' })).status).toBe(204);
    expect([(await me(second.cookie)).status, (await me(third.cookie)).status, (await me(admin.cookie)).status]).toEqual([401, 401, 200]);
    expect((await login('member')).status).toBe(401);
    expect((await login('member', 'another-password')).status).toBe(200);
    await env.DB.prepare('UPDATE sessions SET expires_at = ?').bind(past()).run();
    for (const path of ['/api/me', '/api/rides', '/api/users']) expect((await get(path, { cookie: admin.cookie })).status).toBe(401);
    expect((await me('hatian_session=')).status).toBe(401);
    expect((await me("hatian_session=' OR 1=1 --")).status).toBe(401);
  });

  it('A6 no secrets in responses; SQL text stored as text; bad bodies are 4xx, never 500', async () => {
    const admin = await setupAdmin();
    const member = await registerMember(admin.cookie, 'member');
    const cookie = admin.cookie;
    const evil = "x'); DROP TABLE users;--";
    const made = await post('/api/rides', { clientId: newClientId(), name: evil, date: '2026-01-01', payerId: admin.id, memberIds: [member.id] }, { cookie });
    expect(made.json.name).toBe(evil);
    const e = await post(`/api/rides/${made.json.id}/expenses`, expenseBody([admin.id], { description: evil, clientId: evil }), { cookie });
    expect(e.json.description).toBe(evil);
    const responses = [admin, member, await login('member'), await get('/api/me', { cookie }), await get('/api/users', { cookie }),
      await get('/api/rides', { cookie }), await get(`/api/rides/${made.json.id}`, { cookie }), e];
    expect(JSON.stringify(responses.map((r) => r.json))).not.toMatch(/hash|salt|iteration|password|token/i);
    expect((await get('/api/users', { cookie })).headers.get('Cache-Control')).toBe('no-store');
    expect(Object.keys((await get('/api/users', { cookie })).json[0]).sort()).toEqual(['displayName', 'id', 'username']);

    const paths: [string, string][] = [
      ['POST', '/api/setup'], ['POST', '/api/register'], ['POST', '/api/reset'], ['POST', '/api/links/check'], ['POST', '/api/login'],
      ['POST', '/api/admin/invites'], ['POST', '/api/admin/recover'], ['POST', '/api/rides'], ['PATCH', `/api/rides/${made.json.id}`],
      ['PUT', `/api/rides/${made.json.id}/members`], ['POST', `/api/rides/${made.json.id}/expenses`], ['PATCH', `/api/expenses/${e.json.id}`],
    ];
    const bad = ['{', '', 'null', '[]', '5', '"s"', `{"a":"${'x'.repeat(20_000)}"}`,
      '{"name":{"a":1},"date":[],"payerId":{},"memberIds":{},"username":[],"password":{},"token":[1],"setupToken":{},"kind":[],"status":{},"category":{},"description":[],"amountCentavos":{},"clientId":{}}',
      '{"__proto__":{"isAdmin":true},"memberIds":[9007199254740993],"payerId":1e999,"amountCentavos":1e999}'];
    for (const [method, path] of paths) {
      for (const raw of bad) {
        const r = await call(method, path, { raw, cookie });
        const ok = r.status >= 400 && r.status < 500 && typeof r.json?.error?.code === 'string';
        expect([method, path, raw.slice(0, 40), r.status, ok]).toEqual([method, path, raw.slice(0, 40), r.status, true]);
      }
    }
    expect(await count('users')).toBe(2);
    expect((await get('/api/nothing')).status).toBe(404);
  });

  it('A6 validation limits and messages', async () => {
    const admin = await setupAdmin();
    const cookie = admin.cookie;
    const token = await inviteToken(cookie);
    const reg = async (over: Record<string, unknown>) => (await post('/api/register', account('okname', { token, ...over }))).json.error?.fields;
    const uname = 'Username: 3-30 letters, numbers, _ or .';
    for (const username of ['ab', 'a'.repeat(31), 'has space', 'ñandu', 'a-b', 'abc\n']) expect((await reg({ username })).username).toBe(uname);
    expect((await reg({ password: '1234567' })).password).toBe('Dapat at least 8 characters ang password.');
    expect((await reg({ password: 'x'.repeat(129) })).password).toBeDefined();
    for (const displayName of ['', '   ', 'x'.repeat(41)]) expect((await reg({ displayName })).displayName).toBeDefined();
    expect((await post('/api/register', account('ADMIN', { token }))).json.error.message).toBe('Taken na ang username. Pumili ng iba.');
    expect((await post('/api/register', account('A'.repeat(30), { token, displayName: 'é'.repeat(40), password: 'x'.repeat(128) }))).status).toBe(200);

    const ride = (over: Record<string, unknown>) =>
      post('/api/rides', { clientId: newClientId(), name: 'r', date: '2026-01-01', payerId: admin.id, memberIds: [], ...over }, { cookie });
    for (const name of ['', '  ', 'x'.repeat(61)]) expect((await ride({ name })).json.error.fields.name).toBe('Ilagay ang ride name.');
    for (const date of ['', '2026-02-30', '2025-02-29', '2026-13-01', '01/02/2026', '2026-1-1']) {
      expect((await ride({ date })).json.error.fields.date).toBe('Pumili ng date.');
    }
    for (const over of [{ name: 'x'.repeat(60) }, { name: '🏍'.repeat(60) }, { date: '2028-02-29' }, { date: '1999-12-31' }]) {
      expect((await ride(over)).status).toBe(200);
    }
    const id = (await ride({})).json.id;
    const add = (over: Record<string, unknown>) => post(`/api/rides/${id}/expenses`, expenseBody([admin.id], over), { cookie });
    expect((await add({ description: 'x'.repeat(80) })).status).toBe(200);
    expect((await add({ description: 'x'.repeat(81) })).status).toBe(400);
    expect((await add({ memberIds: [] })).json.error.fields.memberIds).toBe('Pumili ng kahit isang member.');
    for (const over of [{ clientId: '' }, { clientId: 'x'.repeat(101) }, { category: 'fuel' }]) expect((await add(over)).status).toBe(400);
  });

  it('G2 POST expense with description null is refused like PATCH', async () => {
    const a = await makeUser('aaa');
    const id = (await as(a, 'POST', '/api/rides', { clientId: newClientId(), name: 'r', date: '2026-01-01', payerId: a.id, memberIds: [] })).json.id;
    const ok = await as(a, 'POST', `/api/rides/${id}/expenses`, expenseBody([a.id]));
    const patch = await as(a, 'PATCH', `/api/expenses/${ok.json.id}`, { description: null });
    const made = await as(a, 'POST', `/api/rides/${id}/expenses`, expenseBody([a.id], { description: null }));
    expect({ patch: patch.status, post: made.status }).toEqual({ patch: 400, post: 400 });
  });

  it('G3 a repeated POST /api/rides returns the first ride, not a second one', async () => {
    const a = await makeUser('aaa');
    const body = { clientId: newClientId(), name: 'Same', date: '2026-01-01', payerId: a.id, memberIds: [] };
    const first = await as(a, 'POST', '/api/rides', body);
    expect((await as(a, 'POST', '/api/rides', body)).json).toEqual(first.json);
    expect((await as(a, 'GET', '/api/rides')).json.rides.length).toBe(1);
  });
});
