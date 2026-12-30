# Removing the service worker

Use this only if Hatian's service worker misbehaves. For what it normally does, see
[Service worker](../README.md#service-worker).

Reverting the deploy is not enough. Phones keep the old worker, and with no `/sw.js` on the server
they get the app page back, which the browser refuses, so the old worker stays. Deploy the remover
below at `/sw.js` instead.

## Steps

1. Replace the whole content of `src/pwa/sw.js` with the [remover code](#remover-code).
2. In `src/client/main.tsx`, delete the `registerWorker();` line and its import, so the app stops
   registering a worker.
3. Delete `test/client/service-worker.test.tsx` in the same change, because its tests are for the
   normal worker.
4. Run `npm test` and `npm run build`, then deploy (see
   [Deploy to Cloudflare](../README.md#deploy-to-cloudflare)).
5. Keep `/sw.js` deployed for at least a few weeks. A phone is cleaned the next time it opens Hatian
   with signal; phones that have not opened it still have the old worker.
6. To check one phone: open Hatian once with signal, close it, turn on airplane mode and open it
   again. The browser's own "no internet" page (not Hatian's) means the worker is gone.

The home-screen icon stays and keeps opening the app. Only the offline page is lost.

## Remover code

```js
/*
 * Removes Hatian's service worker from phones. Use only if the worker misbehaves: see
 * docs/service-worker-removal.md. It has no fetch handler, so every request goes straight to the network.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('hatian-')).map((name) => caches.delete(name)));
      await self.registration.unregister();
    })(),
  );
});
```

This procedure was tried in a local build, not on the Cloudflare deployment or on a real phone.
