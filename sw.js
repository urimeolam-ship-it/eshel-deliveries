// Keeps the last version of the site itself on the phone, so it opens without reception.
// Customer data and photos come from another address and are never stored here.
const CACHE = 'site'
// The map is large and changes rarely, so it is kept apart and stays when the site itself is replaced.
const MAP = 'map'
const mapEdition = address => /\/map\/[^/]+\//.exec(new URL(address).pathname)?.[0]
const NETWORK_WAIT = 4000
// Some hosts answer with "Vary: Origin", and the page asks for its files with an Origin header that the saved copy lacks.
const ANY = { ignoreVary: true }

async function save(cache, file) {
  const address = new URL(file, self.location.href).href
  if (!(await cache.match(address, ANY))) await cache.add(address)
  if (!address.endsWith('.css')) return
  const css = await (await cache.match(address, ANY)).text()
  const fonts = [...css.matchAll(/url\(["']?([^"')]+\.woff2)/g)].map(m => new URL(m[1], address).href)
  await Promise.all(fonts.map(font => save(cache, font)))
}

/** The page is replaced only after its own files are saved, so the two always match. */
async function saveSite(response) {
  const cache = await caches.open(CACHE)
  const files = [...(await response.clone().text()).matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(m => m[1])
  await Promise.all(files.map(file => save(cache, file)))
  await cache.put('./', response)
}
const getPage = async () => {
  const response = await fetch('./', { cache: 'no-cache' })
  if (!response.ok) throw new Error('site not available')
  return response
}

self.addEventListener('install', event => {
  self.skipWaiting()
  event.waitUntil(getPage().then(saveSite))
})
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

async function fresh(request) {
  const response = await fetch(request)
  if (!response.ok) return response
  const edition = mapEdition(request.url)
  try {
    const cache = await caches.open(edition ? MAP : CACHE)
    await cache.put(request, response.clone())
    // A new edition of the map has its own folder, and takes the place of the old one.
    if (edition) for (const old of await cache.keys()) if (mapEdition(old.url) !== edition) await cache.delete(old)
  } catch { /* no room on the phone: the file itself did arrive */ }
  return response
}
async function page(event) {
  const saved = await caches.match('./', ANY)
  const network = getPage().then(response => {
    event.waitUntil(saveSite(response.clone()).catch(() => {}))
    return response
  })
  if (!saved) return network
  const slow = new Promise(resolve => setTimeout(() => resolve(saved.clone()), NETWORK_WAIT))
  return Promise.race([network.catch(() => saved.clone()), slow])
}
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  // The site asking the server whether a newer version was published: never answered from the saved copy.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.searchParams.has('version-check')) return
  if (request.mode === 'navigate') event.respondWith(page(event))
  // File names change with every version, so a saved file is never outdated.
  else event.respondWith(caches.match(request, ANY).then(saved => saved ?? fresh(request)))
})
