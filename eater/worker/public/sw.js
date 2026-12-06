const CACHE = 'eater-shell-v1'

async function cacheShell() {
  const cache = await caches.open(CACHE)
  const page = await fetch('/app')
  if (!page.ok) throw new Error('The app page did not load')
  const assets = [...(await page.clone().text()).matchAll(/\/assets\/[^"']+/g)].map(([path]) => path)
  await cache.addAll([...new Set(assets), '/api/config'])
  await cache.put('/app', page)
}

self.addEventListener('install', (event) => {
  event.waitUntil(cacheShell().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

async function fromNetwork(request, key) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) await cache.put(key, response.clone())
    return response
  } catch (error) {
    const cached = await cache.match(key)
    if (cached) return cached
    throw error
  }
}

async function fromCache(request) {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (request.mode === 'navigate' && url.pathname === '/app') event.respondWith(fromNetwork(request, '/app'))
  else if (url.pathname === '/api/config') event.respondWith(fromNetwork(request, '/api/config'))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(fromCache(request))
})
