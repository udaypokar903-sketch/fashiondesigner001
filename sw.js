// Tagged — service worker
// App files: network first (updates show up at once), cache as offline fallback.
const CACHE_NAME = 'tagged-cache-v7';
const ASSETS = [
  './index.html',
  './app.js',
  './features.js',
  './manifest.json',
  'https://fonts.googleapis.com/css2?family=Fraunces:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap'
];

self.addEventListener('install', (event)=>{
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache)=> cache.addAll(ASSETS)).catch(()=>{})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event)=>{
  event.waitUntil(
    caches.keys().then((keys)=>
      Promise.all(keys.filter(k=> k!==CACHE_NAME).map(k=> caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event)=>{
  if(event.request.method !== 'GET') return;
  const sameOrigin = new URL(event.request.url).origin === self.location.origin;

  if(sameOrigin){
    event.respondWith(
      fetch(event.request, { cache:'no-cache' }).then((response)=>{
        if(response && response.status === 200){
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache)=> cache.put(event.request, copy));
        }
        return response;
      }).catch(()=> caches.match(event.request).then((c)=> c || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached)=> cached || fetch(event.request).then((response)=>{
      if(response && response.status === 200){
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache)=> cache.put(event.request, copy));
      }
      return response;
    }))
  );
});
