import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv } from './env';
import { ApiError, errors } from './errors';
import { accountRoutes } from './routes/accounts';
import { adminRoutes } from './routes/admin';
import { expenseRoutes } from './routes/expenses';
import { rideRoutes } from './routes/rides';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_BODY_BYTES = 16 * 1024;

const app = new Hono<AppEnv>().basePath('/api');

app.use(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

// CSRF guard: state-changing requests must come from the app's own origin.
app.use(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && c.req.header('Origin') !== new URL(c.req.url).origin) {
    throw errors.forbidden();
  }
  await next();
});

app.use(
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw errors.validation(undefined, 'The request is too large.');
    },
  }),
);

app.route('/', accountRoutes);
app.route('/admin', adminRoutes);
app.route('/rides', rideRoutes);
app.route('/expenses', expenseRoutes);

app.notFound((c) => c.json(errors.notFound().toBody(), 404));

app.onError((error, c) => {
  if (error instanceof ApiError) return c.json(error.toBody(), error.status);
  console.error('Unhandled error:', error.name, error.message);
  return c.json(new ApiError(500, 'server_error', 'Something went wrong. Try again.').toBody(), 500);
});

export default app;
