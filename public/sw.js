// Bump CACHE whenever files in public/ change so installed apps update.
const CACHE = 'prep-planner-v20';
const SHELL = ['./', './index.html', './lists.js', './pdfview.js', './pdfjs/pdf.min.mjs', './pdfjs/pdf.worker.min.mjs', './planner.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // GitHub API etc. go straight to network
  // Network first for the page (so updates arrive), cache fallback when offline.
  // cache:'no-cache' makes the browser re-check with GitHub Pages instead of reusing its own 10-minute HTTP cache.
  const req = e.request.mode === 'navigate' ? fetch(e.request.url, {cache: 'no-cache', credentials: 'same-origin'}) : fetch(e.request, {cache: 'no-cache'});
  e.respondWith(req.then(r => { const c = r.clone(); caches.open(CACHE).then(cc => cc.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('./index.html'))));
});
