/** The service worker's rules, run against a stand-in for the worker's global scope. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import offlineCss from '../../public/offline.css?raw';
import offlinePage from '../../public/offline.html?raw';
import source from '../../src/pwa/sw.js?raw';
import { registerWorker } from '../../src/client/install';

const ORIGIN = 'https://hatian.test';
const FONTS = ['/fonts/barlow-latin-400.woff2?offline', '/fonts/barlow-semi-condensed-latin-700.woff2?offline'];
const OWN = ['/offline.html', '/offline.css', '/offline.js', ...FONTS];

const file = (body: string, type: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': type } });

/** What the server sends for each of the worker's own files. */
function server(url: string): Response {
  if (url === '/offline.html') return file(offlinePage, 'text/html; charset=utf-8');
  if (url === '/offline.css') return file(offlineCss, 'text/css');
  if (url === '/offline.js') return file('', 'text/javascript');
  return file('font', 'font/woff2');
}

type Network = (url: string) => Response | Promise<Response>;
interface FakeRequest {
  method: string;
  url: string;
  mode: string;
}

const addressOf = (request: string | FakeRequest) => (typeof request === 'string' ? request : request.url);

function load(network: Network = server) {
  const listeners: Record<string, (event: any) => void> = {};
  const stores = new Map<string, Map<string, Response>>();
  const asked: string[] = [];
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return {
      put: async (url: string, response: Response) => void store.set(url, response),
      match: async (url: string) => store.get(url)?.clone(),
    };
  };
  const caches = { open, keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name) };
  const self = {
    location: { origin: ORIGIN },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
    addEventListener: (type: string, listener: (event: any) => void) => (listeners[type] = listener),
  };
  const fetch = async (request: string | FakeRequest) => {
    asked.push(addressOf(request));
    return network(addressOf(request));
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, fetch);

  const lifecycle = (type: 'install' | 'activate') => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]!({ waitUntil: (promise: Promise<unknown>) => (done = promise) });
    return done;
  };
  /** Undefined when the worker leaves the request to the browser. */
  const ask = (path: string, { method = 'GET', mode = 'navigate' } = {}) => {
    let answer: Promise<Response> | undefined;
    const url = path.startsWith('http') ? path : ORIGIN + path;
    listeners.fetch!({ request: { method, url, mode }, respondWith: (promise: Promise<Response>) => (answer = promise) });
    return answer;
  };
  const cached = () => [...stores.values()].flatMap((store) => [...store.keys()]);
  return { lifecycle, ask, cached, stores, asked, self };
}

const down: Network = () => Promise.reject(new TypeError('offline'));

/** A worker that installed while the server was reachable; `network` answers everything after that. */
async function installed(network: Network) {
  let online = true;
  const worker = load((url) => (online ? server(url) : network(url)));
  await worker.lifecycle('install');
  online = false;
  return worker;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('what is stored', () => {
  it('is the offline page and its own files, and nothing of the app or the API', async () => {
    const worker = load();
    await worker.lifecycle('install');
    expect(worker.cached().sort()).toEqual([...OWN].sort());
    expect(worker.self.skipWaiting).toHaveBeenCalled();
  });

  it.each([
    ['a missing file answered with the app page', '/offline.css', () => file('<div id="root">', 'text/html')],
    ['the app page in place of the offline page', '/offline.html', () => file('<div id="root">', 'text/html')],
    ['a file that fails', '/offline.js', () => file('', 'text/javascript', 500)],
  ])('is nothing after %s: the install fails', async (_, broken, answer) => {
    const worker = load((url) => (url === broken ? answer() : server(url)));
    await expect(worker.lifecycle('install')).rejects.toThrow();
    expect(worker.cached()).toEqual([]);
  });

  it('is a fresh copy of a redirected answer, which a navigation would otherwise refuse', async () => {
    const worker = load((url) => {
      const response = server(url);
      Object.defineProperty(response, 'redirected', { value: true });
      return response;
    });
    await worker.lifecycle('install');
    const page = [...worker.stores.values()][0]!.get('/offline.html')!;
    expect(page.redirected).toBe(false);
  });

  it('drops older Hatian caches on activation and no others', async () => {
    const worker = load();
    worker.stores.set('hatian-offline-old', new Map());
    worker.stores.set('something-else', new Map());
    await worker.lifecycle('install');
    await worker.lifecycle('activate');
    expect([...worker.stores.keys()].sort()).toEqual(['hatian-offline-__VERSION__', 'something-else']);
    expect(worker.self.clients.claim).toHaveBeenCalled();
  });
});

describe('what is answered', () => {
  it.each([
    ['/api/rides', {}],
    ['/api', {}],
    ['/api/login', { method: 'POST', mode: 'cors' }],
    ['/api/me', { mode: 'cors' }],
    ['/rides', { method: 'POST' }],
    ['/', { mode: 'cors' }],
    ['/index.html', { mode: 'no-cors' }],
    ['/assets/index-abc.js', { mode: 'cors' }],
    ['/assets/index-abc.css', { mode: 'no-cors' }],
    ['/fonts/barlow-latin-400.woff2', { mode: 'cors' }],
    ['https://elsewhere.test/', {}],
  ])('leaves %s %o to the browser', async (path, init) => {
    const worker = await installed(down);
    expect(worker.ask(path, init)).toBeUndefined();
  });

  it.each([200, 404, 500])('shows a %d from the server as it is', async (status) => {
    const worker = await installed(() => file('from the server', 'text/html', status));
    const answer = await worker.ask('/rides')!;
    expect(answer.status).toBe(status);
    expect(await answer.text()).toBe('from the server');
  });

  it.each(['/', '/rides', '/ride/5/add', '/register', '/login'])('shows the offline page at %s with no connection', async (path) => {
    const worker = await installed(down);
    expect(await (await worker.ask(path)!).text()).toBe(offlinePage);
  });

  it('gives up on a page that has not answered in 8 seconds', async () => {
    const worker = await installed(() => new Promise<Response>(() => {}));
    vi.useFakeTimers();
    let answer: Response | undefined;
    void worker.ask('/rides')!.then((response) => (answer = response));
    await vi.advanceTimersByTimeAsync(7999);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer!.text()).toBe(offlinePage);
  });

  it('keeps waiting for the network if the stored page is gone', async () => {
    const worker = load(() => file('slow but there', 'text/html'));
    expect(await (await worker.ask('/rides')!).text()).toBe('slow but there');
  });

  it('serves its own files from storage', async () => {
    const worker = await installed(down);
    for (const path of OWN.slice(1)) expect((await worker.ask(path, { mode: 'no-cors' })!).ok).toBe(true);
  });
});

describe('the offline page', () => {
  it('works under the security policy and shows no names or amounts', () => {
    expect(offlinePage).not.toMatch(/<style|\sstyle=|\son[a-z]+=|<script(?![^>]*\ssrc=)/i);
    expect(offlinePage).not.toContain('₱');
    expect(offlinePage).toContain('Wala kang signal');
    expect(offlinePage).toContain('Try again');
  });
});

describe('registration', () => {
  const stub = (register: (...args: unknown[]) => Promise<unknown>) =>
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
  afterEach(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it('happens in a production build only', () => {
    const register = vi.fn(async () => {});
    stub(register);
    registerWorker(false);
    expect(register).not.toHaveBeenCalled();
    registerWorker(true);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('can fail without breaking the app', async () => {
    const register = vi.fn(async () => Promise.reject(new Error('blocked')));
    stub(register);
    expect(() => registerWorker(true)).not.toThrow();
    await Promise.resolve();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('is skipped where the browser has no service workers', () => {
    expect(() => registerWorker(true)).not.toThrow();
  });
});
