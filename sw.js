/* Reco citernes : l'appli s'ouvre toujours depuis sa copie sur le téléphone, sans attendre le réseau.
   À chaque mise à jour des fichiers, changer VERSION. La nouvelle version attend votre accord. */
const VERSION = '1.2.0', PREFIXE = 'citernes-', CACHE = PREFIXE + VERSION;
const FICHIERS = ['./', './index.html', './style.css', './app.js', './ouverture.js', './base.js', './generateur.js', './manifest.json', './lib/leaflet.js', './lib/leaflet.css', './lib/jszip.min.js', './lib/inter.woff2', './icones/icone-192.png', './icones/icone-512.png', './icones/icone-1024.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS.map(f => new Request(f, {cache: 'reload'}))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(l => Promise.all(l.filter(k => k.startsWith(PREFIXE) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'version') e.source.postMessage({version: VERSION}); if (e.data === 'activer') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // cartes : gérées par l'appli
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, {ignoreSearch: true})).then(r => r || fetch(e.request)));
});
