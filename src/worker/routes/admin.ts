import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { errors } from '../errors';
import { createLink } from '../services/links';
import { requireAdmin, requireAuth } from '../sessions';
import { parseLinkRequest, readBody } from '../validation';

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.post('/invites', requireAuth, requireAdmin, async (c) => {
  const request = parseLinkRequest(await readBody(c));
  const userId = request.kind === 'reset' ? request.userId : null;
  if (userId !== null && !(await c.env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(userId).first())) {
    throw errors.notFound('Hindi makita ang member.');
  }
  return c.json(await createLink(c.env.DB, new URL(c.req.url).origin, c.get('user').id, request.kind, userId));
});
