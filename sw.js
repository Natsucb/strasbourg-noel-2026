// Garde une copie du site pour l'ouvrir même sans réseau.
// Réseau d'abord (toujours la dernière version), copie en secours.
const CACHE = "sx-v14";
const SHELL = ["./", "index.html", "famille.js?v=14", "manifest.webmanifest", "icon-192.png", "apple-touch-icon.png", "souvenirs.js?v=14", "album-ui.js?v=13", "album.css?v=13", "album.html"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(f => new Request(f, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const mine = u.origin === location.origin;
  const lib = /unpkg\.com|www\.gstatic\.com|fonts\.(googleapis|gstatic)\.com/.test(u.host);
  if (!mine && !lib) return; // tuiles de carte et itinéraires : toujours en direct
  // nos fichiers : on redemande toujours au serveur (sinon le téléphone garde l'ancienne version ~10 min)
  e.respondWith(fetch(e.request, mine ? { cache: "no-cache" } : {}).then(r => {
    if (r.ok || r.type === "opaque") { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("./"))));
});
