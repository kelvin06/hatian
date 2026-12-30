import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { errors } from '../errors';
import { checkSetupKey, createFirstAdmin, hasUsers, logIn, registerWithInvite, resetPassword } from '../services/accounts';
import { createLink, findLink } from '../services/links';
import { endSession, requireAuth, startSession } from '../sessions';
import { parseCredentials, parseNewAccount, parseNewPassword, readBody } from '../validation';

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get('/status', async (c) => c.json({ setupAvailable: !(await hasUsers(c.env.DB)) }));

accountRoutes.post('/setup', async (c) => {
  const body = await readBody(c);
  await checkSetupKey(c.env.DB, c.env.SETUP_TOKEN, body.setupToken);
  if (await hasUsers(c.env.DB)) throw errors.setupDone();
  const { user, passwordHash } = await createFirstAdmin(c.env.DB, parseNewAccount(body));
  await startSession(c, user.id, passwordHash);
  return c.json(user);
});

accountRoutes.post('/register', async (c) => {
  const body = await readBody(c);
  const link = await findLink(c.env.DB, body.token, 'invite');
  const { user, passwordHash } = await registerWithInvite(c.env.DB, link.tokenHash, parseNewAccount(body));
  await startSession(c, user.id, passwordHash);
  return c.json(user);
});

accountRoutes.post('/reset', async (c) => {
  const body = await readBody(c);
  const link = await findLink(c.env.DB, body.token, 'reset');
  await resetPassword(c.env.DB, link.tokenHash, parseNewPassword(body));
  return c.body(null, 204);
});

accountRoutes.post('/links/check', async (c) => {
  const body = await readBody(c);
  const { kind, username } = await findLink(c.env.DB, body.token);
  return c.json(username === null ? { kind } : { kind, username });
});

accountRoutes.post('/login', async (c) => {
  const { username, password } = parseCredentials(await readBody(c));
  const { user, passwordHash } = await logIn(c.env.DB, username, password);
  // False only if the password was reset while it was being checked.
  if (!(await startSession(c, user.id, passwordHash))) throw errors.badCredentials();
  return c.json(user);
});

accountRoutes.post('/logout', requireAuth, async (c) => {
  await endSession(c);
  return c.body(null, 204);
});

accountRoutes.get('/me', requireAuth, (c) => c.json(c.get('user')));

accountRoutes.get('/users', requireAuth, async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, username, display_name AS displayName FROM users ORDER BY display_name COLLATE NOCASE, id',
  ).all();
  return c.json(results);
});

accountRoutes.post('/admin/recover', async (c) => {
  const body = await readBody(c);
  await checkSetupKey(c.env.DB, c.env.SETUP_TOKEN, body.setupToken);
  const admin = await c.env.DB.prepare('SELECT id FROM users WHERE is_admin = 1 ORDER BY id LIMIT 1').first<{ id: number }>();
  if (!admin) throw errors.notFound('There is no admin account yet. Do the first-time setup.');
  return c.json(await createLink(c.env.DB, new URL(c.req.url).origin, admin.id, 'reset', admin.id));
});
