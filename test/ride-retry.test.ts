import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { count } from './helpers';
import { addExpense, as, makeUser, newClientId, snapshot } from './ride-helpers';

const rideBody = (payerId: number, extra: Record<string, unknown> = {}) => ({
  clientId: newClientId(),
  name: 'Tagaytay',
  date: '2026-12-20',
  payerId,
  memberIds: [] as number[],
  ...extra,
});

describe('POST /api/rides clientId', () => {
  it('is required, 1-100 characters, and a refused request writes nothing', async () => {
    const a = await makeUser('aaa');
    for (const clientId of [undefined, null, '', 'x'.repeat(101), 5, ['a']]) {
      const response = await as(a, 'POST', '/api/rides', rideBody(a.id, { clientId }));
      expect(response.status).toBe(400);
      expect(response.json.error.fields).toEqual({ clientId: 'Send a client id of 1-100 characters.' });
    }
    expect(await count('rides')).toBe(0);
    expect((await as(a, 'POST', '/api/rides', rideBody(a.id, { clientId: 'x'.repeat(100) }))).status).toBe(200);
  });

  it('a repeat returns the first ride as it is now, whatever else was sent, with no new rows', async () => {
    const [a, b, c] = [await makeUser('aaa'), await makeUser('bbb'), await makeUser('ccc')];
    const body = rideBody(a.id, { memberIds: [b.id] });
    const first = await as(a, 'POST', '/api/rides', body);
    const before = await snapshot();
    for (const change of [{}, { name: 'Other', payerId: c.id, memberIds: [c.id] }, { name: '', memberIds: 'x' }]) {
      const repeat = await as(a, 'POST', '/api/rides', { ...body, ...change });
      expect(repeat.status).toBe(200);
      expect(repeat.json).toEqual(first.json);
    }
    expect(await snapshot()).toBe(before);

    await addExpense(a, first.json.id, [a.id]);
    await as(a, 'PATCH', `/api/rides/${first.json.id}`, { status: 'closed' });
    expect((await as(a, 'POST', '/api/rides', body)).json).toEqual({ ...first.json, status: 'closed' });
    expect(await count('rides')).toBe(1);
  });

  it('keys belong to their creator: another user with the same key gets their own ride', async () => {
    const [a, b] = [await makeUser('aaa'), await makeUser('bbb')];
    const mine = await as(a, 'POST', '/api/rides', rideBody(a.id, { clientId: 'k' }));
    const theirs = await as(b, 'POST', '/api/rides', rideBody(b.id, { clientId: 'k' }));
    expect(theirs.json.id).not.toBe(mine.json.id);
    expect(theirs.json.createdBy).toBe(b.id);
  });

  it('concurrent repeats make one ride and one set of members', async () => {
    const [a, b] = [await makeUser('aaa'), await makeUser('bbb')];
    const body = rideBody(a.id, { memberIds: [b.id] });
    const all = await Promise.all(Array.from({ length: 10 }, () => as(a, 'POST', '/api/rides', body)));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(new Set(all.map((r) => r.json.id)).size).toBe(1);
    expect(await count('rides')).toBe(1);
    expect(await count('ride_members')).toBe(2);
  });

  it('after the ride is deleted, its key makes a new ride', async () => {
    const a = await makeUser('aaa');
    const body = rideBody(a.id);
    const first = await as(a, 'POST', '/api/rides', body);
    await as(a, 'DELETE', `/api/rides/${first.json.id}`);
    const again = await as(a, 'POST', '/api/rides', body);
    expect(again.json.id).toBeGreaterThan(first.json.id);
  });
});

describe('migration 0002', () => {
  it('applies to a database that already has 0001 data, keeping it', async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, 1));
    const a = await makeUser('aaa');
    const insert = env.DB.prepare(
      `INSERT INTO rides (name, ride_date, created_by, payer_id, created_at) VALUES ('Old', '2026-01-01', ?1, ?1, 'now')`,
    ).bind(a.id);
    await env.DB.batch([insert, insert, env.DB.prepare('INSERT INTO ride_members VALUES (1, ?, 1)').bind(a.id)]);

    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    expect((await env.DB.prepare('SELECT id, client_id FROM rides ORDER BY id').all()).results).toEqual([
      { id: 1, client_id: null },
      { id: 2, client_id: null },
    ]);
    expect(await count('ride_members')).toBe(1);
    expect((await as(a, 'POST', '/api/rides', rideBody(a.id))).json.id).toBe(3);
    expect((await as(a, 'GET', '/api/rides/1')).json.ride.name).toBe('Old');
  });
});
