"use strict";
const SHELL = "trippack-shell-v7", TILES = "trippack-tiles-v1";
const FILES = ["/", "/static/css/app.css", "/static/js/app.js", "/static/manifest.json", "/static/img/icon.svg",
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"];
self.addEventListener("install", e => {
    e.waitUntil(caches.open(SHELL).then(c => Promise.allSettled(FILES.map(f => c.add(f)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => e.waitUntil(// delete old caches so phones never keep an outdated app
caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const store = (req, r) => { if (r.ok) {
    const k = r.clone();
    caches.open(SHELL).then(c => c.put(req, k));
} return r; };
function netFirst(req) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
    return fetch(req, { signal: ctl.signal }).then(r => { clearTimeout(t); return store(req, r); })
        .catch(() => { clearTimeout(t); return caches.match(req, { ignoreSearch: true }).then(h => h || Response.error()); });
}
self.addEventListener("fetch", e => {
    const u = new URL(e.request.url);
    if (e.request.method !== "GET" || u.pathname.startsWith("/admin") || u.pathname.startsWith("/business"))
        return;
    if (u.hostname.endsWith("tile.openstreetmap.org")) { // map tiles: saved as they are viewed
        e.respondWith(caches.open(TILES).then(c => c.match(e.request).then(hit => hit ||
            fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; }).catch(() => new Response("", { status: 504 })))));
        return;
    }
    if (u.pathname.startsWith("/media/")) { // photos and audio: saved copy first
        e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => r.status === 200 ? store(e.request, r) : r)));
        return;
    }
    if (u.pathname.startsWith("/api/")) {
        e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
        return;
    }
    if (u.origin === location.origin) {
        e.respondWith(netFirst(e.request));
        return;
    } // the app itself
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => store(e.request, r)))); // map library
});
