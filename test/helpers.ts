import { env, exports } from 'cloudflare:workers';

export const ORIGIN = 'https://hatian.test';
export const SETUP_TOKEN = 'test-setup-token-0123456789abcdef';
export const PASSWORD = 'password-123';

export interface Options {
  body?: unknown;
  raw?: string;
  cookie?: string;
  /** null sends no Origin header. */
  origin?: string | null;
  /** Sent as CF-Connecting-IP, which Cloudflare adds in production. */
  ip?: string;
}

export async function call(method: string, path: string, options: Options = {}) {
  const headers = new Headers();
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.set('Origin', origin);
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.ip !== undefined) headers.set('CF-Connecting-IP', options.ip);
  const body = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await (exports as unknown as { default: Fetcher }).default.fetch(ORIGIN + path, {
    method,
    headers,
    body,
  });
  const text = await response.text();
  const setCookie = response.headers.get('Set-Cookie');
  return {
    status: response.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json: (text ? JSON.parse(text) : null) as any,
    setCookie,
    cookie: setCookie?.split(';')[0] ?? '',
    headers: response.headers,
  };
}

export const post = (path: string, body?: unknown, options: Options = {}) => call('POST', path, { ...options, body });
export const get = (path: string, options: Options = {}) => call('GET', path, options);

export const account = (username: string, extra: Record<string, unknown> = {}) => ({
  username,
  displayName: `Test ${username}`,
  password: PASSWORD,
  ...extra,
});

export async function setupAdmin(username = 'admin') {
  const response = await post('/api/setup', account(username, { setupToken: SETUP_TOKEN }));
  return { ...response, id: response.json.id as number };
}

export const tokenFrom = (url: string) => new URL(url).hash.slice('#token='.length);

export async function inviteToken(adminCookie: string): Promise<string> {
  const response = await post('/api/admin/invites', { kind: 'invite' }, { cookie: adminCookie });
  return tokenFrom(response.json.url);
}

export async function resetToken(adminCookie: string, userId: number): Promise<string> {
  const response = await post('/api/admin/invites', { kind: 'reset', userId }, { cookie: adminCookie });
  return tokenFrom(response.json.url);
}

export async function registerMember(adminCookie: string, username: string) {
  const response = await post('/api/register', account(username, { token: await inviteToken(adminCookie) }));
  return { ...response, id: response.json.id as number };
}

export const count = async (table: string): Promise<number> =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

export const past = () => new Date(Date.now() - 1000).toISOString();
