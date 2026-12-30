import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { deleteExpense, updateExpense } from '../services/expenses';
import { requireAuth } from '../sessions';
import { parseId, peekBody } from '../validation';

export const expenseRoutes = new Hono<AppEnv>();

expenseRoutes.patch('/:id', requireAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  const { body, bodyError } = await peekBody(c);
  return c.json(await updateExpense(c.env.DB, id, c.get('user').id, body, bodyError));
});

expenseRoutes.delete('/:id', requireAuth, async (c) => {
  await deleteExpense(c.env.DB, parseId(c.req.param('id')), c.get('user').id);
  return c.body(null, 204);
});
