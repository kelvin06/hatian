import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { addExpense } from '../services/expenses';
import { createRide, deleteRide, getRide, listRides, setMembers, updateRide } from '../services/rides';
import { requireAuth } from '../sessions';
import { parseId, peekBody, readBody } from '../validation';

export const rideRoutes = new Hono<AppEnv>();

rideRoutes.get('/', requireAuth, async (c) => c.json(await listRides(c.env.DB, c.get('user').id)));

rideRoutes.post('/', requireAuth, async (c) =>
  c.json(await createRide(c.env.DB, c.get('user').id, await readBody(c))),
);

rideRoutes.get('/:id', requireAuth, async (c) =>
  c.json(await getRide(c.env.DB, parseId(c.req.param('id')), c.get('user').id)),
);

rideRoutes.patch('/:id', requireAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  const { body, bodyError } = await peekBody(c);
  return c.json(await updateRide(c.env.DB, id, c.get('user').id, body, bodyError));
});

rideRoutes.delete('/:id', requireAuth, async (c) => {
  await deleteRide(c.env.DB, parseId(c.req.param('id')), c.get('user').id);
  return c.body(null, 204);
});

rideRoutes.put('/:id/members', requireAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  const { body, bodyError } = await peekBody(c);
  return c.json(await setMembers(c.env.DB, id, c.get('user').id, body, bodyError));
});

rideRoutes.post('/:id/expenses', requireAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  const { body, bodyError } = await peekBody(c);
  return c.json(await addExpense(c.env.DB, id, c.get('user').id, body, bodyError));
});
