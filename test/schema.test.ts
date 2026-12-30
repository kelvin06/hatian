import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { count } from './helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const names = async (sql: string) => (await env.DB.prepare(sql).all<{ name: string }>()).results.map((r) => r.name);

const user = (id: number, username: string) =>
  run(
    `INSERT INTO users (id, username, display_name, password_hash, password_salt, password_iterations, created_at)
     VALUES (?, ?, 'Test', 'h', 's', 1, ?)`,
    id,
    username,
    NOW,
  );
const expense = (clientId: string, createdBy = 1, rideId = 1, amount: number = 100, category = 'food') =>
  run(
    `INSERT INTO expenses (ride_id, category, amount_centavos, created_by, client_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    rideId,
    category,
    amount,
    createdBy,
    clientId,
    NOW,
    NOW,
  );
const ride = (id: number, status = 'open') =>
  run(
    `INSERT INTO rides (id, name, ride_date, created_by, payer_id, status, created_at) VALUES (?, 'Ride', '2026-01-01', 1, 1, ?, ?)`,
    id,
    status,
    NOW,
  );

beforeEach(async () => {
  await user(1, 'alpha');
  await user(2, 'bravo');
  await ride(1);
  await ride(2);
});

describe('schema', () => {
  it('has all tables, columns and indexes, and migrating again changes nothing', async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await names(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%\\_%' ESCAPE '\\'`)).toEqual(
      expect.arrayContaining(['users', 'sessions', 'invites', 'rides', 'expenses']),
    );
    for (const table of ['ride_members', 'expense_shares', 'login_attempts']) {
      expect(await count(table)).toBe(0);
    }
    const columns = await names("SELECT name FROM pragma_table_info('users')");
    expect(columns).toContain('password_iterations');
    expect(columns).not.toContain('failed_logins');
    expect(columns).not.toContain('locked_until');
    expect(await names("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx%' ORDER BY name")).toEqual([
      'idx_expense_shares_user_id',
      'idx_expenses_ride_id',
      'idx_ride_members_user_id',
      'idx_rides_created_by_client_id',
      'idx_sessions_user_id',
    ]);
  });

  it('enforces uniqueness', async () => {
    await expect(user(3, 'ALPHA')).rejects.toThrow(/UNIQUE/);
    await expense('c1');
    await expect(expense('c1')).rejects.toThrow(/UNIQUE/);
    await expense('c1', 2);
    await expense('c1', 1, 2);
    await run('INSERT INTO ride_members VALUES (1, 1, 1)');
    await expect(run('INSERT INTO ride_members VALUES (1, 2, 1)')).rejects.toThrow(/UNIQUE/);
  });

  it('enforces checks and NOT NULL keys', async () => {
    for (const amount of [0, -1, 1.5, 100_000_001]) await expect(expense('x', 1, 1, amount)).rejects.toThrow(/CHECK/);
    await expense('min', 1, 1, 1);
    await expense('max', 1, 1, 100_000_000);
    await expect(expense('x', 1, 1, 100, 'toll')).rejects.toThrow(/CHECK/);
    await expect(ride(3, 'paid')).rejects.toThrow(/CHECK/);
    await expect(run("INSERT INTO invites VALUES ('t', 'other', NULL, 1, ?, NULL)", NOW)).rejects.toThrow(/CHECK/);
    await expect(run('INSERT INTO expense_shares VALUES (1, 1, -1)')).rejects.toThrow(/CHECK/);
    await expect(run('INSERT INTO sessions VALUES (NULL, 1, ?)', NOW)).rejects.toThrow(/NOT NULL/);
    await expect(run('INSERT INTO ride_members VALUES (NULL, 1, 1)')).rejects.toThrow(/NOT NULL/);
    await expect(run('INSERT INTO expense_shares VALUES (1, NULL, 1)')).rejects.toThrow(/NOT NULL/);
  });

  it('enforces foreign keys and cascades a ride delete', async () => {
    await expect(run('INSERT INTO sessions VALUES (?, 99, ?)', 't', NOW)).rejects.toThrow(/FOREIGN KEY/);
    await expect(run('INSERT INTO ride_members VALUES (99, 1, 1)')).rejects.toThrow(/FOREIGN KEY/);
    await expect(run('INSERT INTO expense_shares VALUES (99, 1, 1)')).rejects.toThrow(/FOREIGN KEY/);
    await run('INSERT INTO ride_members VALUES (1, 1, 1)');
    await expense('c1');
    await run('INSERT INTO expense_shares SELECT id, 1, 100 FROM expenses');
    await run('DELETE FROM rides WHERE id = 1');
    for (const table of ['ride_members', 'expenses', 'expense_shares']) expect(await count(table)).toBe(0);
  });
});
