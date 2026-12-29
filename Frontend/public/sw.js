/* Makes the app installable and shows a plain page without a connection. Company data is never kept on the device:
   only the app's own built files are, and those have a new name whenever they change. */
const CACHE = "app-files-1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    e.respondWith(fetch(request).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (!url.pathname.startsWith("/assets/") && url.pathname !== "/icon-192.png") return;
  e.respondWith(
    caches.match(request).then((hit) => hit ?? fetch(request).then((res) => {
      // The web server answers a missing file with the home page; keeping that would break the app.
      if (res.ok && !(res.headers.get("content-type") ?? "").includes("text/html")) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
      }
      return res;
    })),
  );
});
