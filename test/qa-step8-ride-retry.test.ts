// QA re-check of the POST /api/rides clientId change: scoping, concurrency and the client's retry writes.
import { describe, expect, it } from 'vitest';
import { count } from './helpers';
import { as, invariantBreaks, makeRide, makeUser, newClientId, snapshot } from './ride-helpers';

const body = (payerId: number, extra: Record<string, unknown> = {}) => ({
  clientId: newClientId(),
  name: 'Retry ride',
  date: '2026-12-20',
  payerId,
  memberIds: [] as number[],
  ...extra,
});

describe('QA step 8: ride clientId', () => {
  it('another user sending the creator key never gets the creator ride, member of it or not', async () => {
    const f = await makeRide();
    const sent = body(f.payer.id, { clientId: 'shared-key' });
    const first = await as(f.creator, 'POST', '/api/rides', sent);
    for (const other of [f.payer, f.outsider, f.admin]) {
      const theirs = await as(other, 'POST', '/api/rides', body(other.id, { clientId: 'shared-key', name: 'Mine' }));
      expect(theirs.status).toBe(200);
      expect(theirs.json).toMatchObject({ createdBy: other.id, name: 'Mine' });
      expect(theirs.json.id).not.toBe(first.json.id);
    }
    // With nothing but the key, a stranger learns nothing.
    const stranger = await makeUser('stranger');
    const probe = await as(stranger, 'POST', '/api/rides', { clientId: 'shared-key' });
    expect(probe.status).toBe(400);
    expect(JSON.stringify(probe.json)).not.toContain('Retry ride');
  });

  it('a repeat still needs a session and the app Origin', async () => {
    const a = await makeUser('aaa');
    const sent = body(a.id);
    await as(a, 'POST', '/api/rides', sent);
    expect((await as(null, 'POST', '/api/rides', sent)).status).toBe(401);
    expect((await as(a, 'POST', '/api/rides', sent, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await as(a, 'POST', '/api/rides', sent, { origin: null })).status).toBe(403);
  });

  it('parallel requests with one key and different bodies give one ride built from one body', async () => {
    const [a, b, c] = [await makeUser('aaa'), await makeUser('bbb'), await makeUser('ccc')];
    for (let round = 0; round < 10; round += 1) {
      const clientId = newClientId();
      const variants = [
        body(b.id, { clientId, name: 'B' }),
        body(c.id, { clientId, name: 'C' }),
        body(a.id, { clientId, name: 'A' }),
      ];
      const all = await Promise.all(variants.map((v) => as(a, 'POST', '/api/rides', v)));
      expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(new Set(all.map((r) => JSON.stringify(r.json))).size).toBe(1);
      const ride = all[0]!.json;
      const members = (await as(a, 'GET', `/api/rides/${ride.id}`)).json.members.map((m: { userId: number }) => m.userId);
      expect(members).toEqual([...new Set([a.id, ride.payerId])]);
    }
    expect(await count('rides')).toBe(10);
  });

  it('a creator who is not payer gains nothing through the retry update routes', async () => {
    const f = await makeRide();
    const sent = body(f.payer.id, { memberIds: [f.member.id] });
    const id = (await as(f.creator, 'POST', '/api/rides', sent)).json.id;
    const before = await snapshot();

    // Edited retry: the create writes nothing, and taking over the payer is refused.
    const repeat = await as(f.creator, 'POST', '/api/rides', { ...sent, payerId: f.creator.id });
    expect(repeat.json.payerId).toBe(f.payer.id);
    expect((await as(f.creator, 'PATCH', `/api/rides/${id}`, { payerId: f.creator.id })).status).toBe(403);
    expect(await snapshot()).toBe(before);

    // Unticking the payer cannot remove them.
    const members = await as(f.creator, 'PUT', `/api/rides/${id}/members`, { memberIds: [f.creator.id] });
    expect(members.json.map((m: { userId: number }) => m.userId)).toEqual([f.creator.id, f.payer.id]);
  });

  it('after the payer closes the ride, a repeat reads it and every follow-up write is refused', async () => {
    const f = await makeRide();
    const sent = body(f.payer.id, { memberIds: [f.member.id] });
    const id = (await as(f.creator, 'POST', '/api/rides', sent)).json.id;
    await as(f.payer, 'PATCH', `/api/rides/${id}`, { status: 'closed' });
    const before = await snapshot();
    const repeat = await as(f.creator, 'POST', '/api/rides', { ...sent, name: 'Edited' });
    expect(repeat.json).toMatchObject({ id, status: 'closed', name: 'Retry ride' });
    expect((await as(f.creator, 'PATCH', `/api/rides/${id}`, { name: 'Edited' })).status).toBe(409);
    expect((await as(f.creator, 'PUT', `/api/rides/${id}/members`, { memberIds: [] })).status).toBe(409);
    expect(await snapshot()).toBe(before);
    expect(await invariantBreaks()).toBe(0);
  });

  it('keys are matched exactly, including quotes, unicode and case', async () => {
    const a = await makeUser('aaa');
    const keys = ["' OR 1=1 --", 'Key', 'key', 'key ', 'ñ'.repeat(100)];
    for (const clientId of keys) expect((await as(a, 'POST', '/api/rides', body(a.id, { clientId }))).status).toBe(200);
    expect(await count('rides')).toBe(keys.length);
    for (const clientId of keys) await as(a, 'POST', '/api/rides', body(a.id, { clientId }));
    expect(await count('rides')).toBe(keys.length);
  });
});
