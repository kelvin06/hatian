/*
 * Hatian's service worker. It does one thing: when a page cannot be loaded, it shows the offline
 * page. The app, its scripts and styles, and everything under /api always come from the network and
 * are never stored here, so a deploy is picked up on the next load and no amounts stay on a phone.
 *
 * The build writes this file to /sw.js and fills in the version from the files in public/, so any
 * change to the offline page replaces the old cache.
 */
const PREFIX = 'hatian-';
const CACHE = `${PREFIX}offline-__VERSION__`;
const PAGE = '/offline.html';
/** How long a page may take to start answering before the offline page is shown instead. */
const WAIT_MILLISECONDS = 8000;

/** The offline page and its own files, with the type each must arrive as. */
const FILES = new Map([
  [PAGE, 'text/html'],
  ['/offline.css', 'text/css'],
  ['/offline.js', 'javascript'],
  // "?offline" keeps these apart from the app's own requests for the same fonts.
  ['/fonts/barlow-latin-400.woff2?offline', 'font/woff2'],
  ['/fonts/barlow-semi-condensed-latin-700.woff2?offline', 'font/woff2'],
]);

/**
 * A missing file is answered with the app's index.html and status 200, so the type and, for the
 * page, a marker are checked too. Any failure fails the install and the previous worker stays.
 */
async function download([url, type]) {
  const response = await fetch(url, { cache: 'reload' });
  const sent = response.headers.get('Content-Type') || '';
  if (!response.ok || !sent.includes(type)) throw new Error(`Not precached: ${url}`);
  const body = await response.arrayBuffer();
  if (url === PAGE && !new TextDecoder().decode(body).includes('name="hatian-offline"')) {
    throw new Error(`Not the offline page: ${url}`);
  }
  // A fresh copy: a redirected response (/offline.html may go to /offline) is refused for a page.
  return [url, new Response(body, { status: 200, headers: response.headers })];
}

async function install() {
  const files = await Promise.all([...FILES].map(download));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([url, response]) => cache.put(url, response)));
  await self.skipWaiting();
}

async function activate() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
  await self.clients.claim();
}

const stored = async (url) => (await caches.open(CACHE)).match(url, { ignoreVary: true });

/** Every answer from the server is shown as it is, errors included. Only no answer is replaced. */
async function navigation(request) {
  const network = fetch(request);
  // It can still fail after the offline page has been given.
  network.catch(() => {});
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, WAIT_MILLISECONDS);
  });
  try {
    const answer = await Promise.race([network, late]);
    if (answer) return answer;
  } catch {
    // No connection: fall through to the offline page.
  } finally {
    clearTimeout(timer);
  }
  // Without the page (storage was cleared), keep waiting for the network as if there were no worker.
  return (await stored(PAGE)) || network;
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigation(request));
    return;
  }
  const own = url.pathname + url.search;
  if (FILES.has(own)) event.respondWith(stored(own).then((found) => found || fetch(request)));
});
