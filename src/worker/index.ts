import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv } from './env';
import { ApiError, errors } from './errors';
import { accountRoutes } from './routes/accounts';
import { adminRoutes } from './routes/admin';
import { expenseRoutes } from './routes/expenses';
import { rideRoutes } from './routes/rides';
import { SECURITY_HEADERS } from './security-headers';
import { deleteOldRows } from './services/cleanup';
import { countRequest } from './services/limit';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_BODY_BYTES = 16 * 1024;

const app = new Hono<AppEnv>().basePath('/api');

app.use(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
});

// CSRF guard: state-changing requests must come from the app's own origin.
app.use(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && c.req.header('Origin') !== new URL(c.req.url).origin) {
    throw errors.forbidden();
  }
  await next();
});

// The routes that take a password or the setup key: limited per address, then old rows are removed.
// Cloudflare sets CF-Connecting-IP; a request without it did not come through Cloudflare.
app.on('POST', ['/login', '/setup', '/admin/recover'], async (c, next) => {
  const address = c.req.header('CF-Connecting-IP');
  if (address !== undefined) await countRequest(c.env.DB, address);
  try {
    await deleteOldRows(c.env.DB);
  } catch (error) {
    console.error('Cleanup failed:', error instanceof Error ? error.message : error);
  }
  await next();
});

app.use(
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw errors.validation(undefined, 'Masyadong malaki ang ipinadala.');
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
