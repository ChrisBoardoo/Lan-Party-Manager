// LPM's service worker: Web Push + ephemeral Web Share Target handoff.
//
// Deliberately no app-asset cache. Normal GET/navigation requests are never
// intercepted, so a phone can't keep running an old build after a deploy (the
// WebView2 cache trap of CLAUDE.md, phone edition). Only `POST /share-chat`
// (from Android's system Share sheet via site.webmanifest `share_target`) is
// handled here, stashed briefly in `lpm-share-target-v1`, and immediately
// purged once CravingChatSection reads it.
//
// Registered by src/lib/push.ts (registerServiceWorker): over https only, and
// never inside the desktop app's iframe, which has its own notifications.
// Served with Cache-Control: no-cache (frontend/nginx.conf, location = /sw.js)
// so a new version is picked up at the next launch. Plain JavaScript outside
// the Vite bundle: it must keep a fixed URL, or every deploy would orphan the
// registrations (and their push subscriptions).
//
// The payload, encrypted end to end by the backend (router_push.py):
// { title, body, url, tag }.

const DEFAULT_TITLE = 'LAN Party Manager'
const ICON = '/android-chrome-192x192.png'
// The message the app answers in src/lib/push.ts (listenForPushNavigation).
const NAVIGATE = 'lpm-push-navigate'
// Ephemeral handoff cache for Android PWA share_target (read & deleted by src/lib/shareTarget.ts).
const SHARE_CACHE_NAME = 'lpm-share-target-v1'
const SHARE_META_KEY = '/__lpm_share_meta__'
const SHARE_FILE_KEY = '/__lpm_share_file__'
// Minimal offline fallback page ONLY (never caches JS/CSS/API bundles).
const OFFLINE_CACHE_NAME = 'lpm-offline-v1'
const OFFLINE_URL = '/offline.html'

// Take over at once: pre-cache only /offline.html, never app assets.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE_NAME)
      .then((cache) => cache.add(OFFLINE_URL))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

/** A path inside this app, or '/': a notification never sends anyone to
 *  another site, whatever the payload says. Same rule as safeAppPath() in
 *  src/lib/push.ts — this file can't import it. */
function safePath(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return '/'
  try {
    // The origin check is the real guard: the URL parser turns "/\evil.com"
    // or "/\t/evil.com" into a protocol-relative URL to another host.
    const parsed = new URL(url, self.location.origin)
    if (parsed.origin !== self.location.origin) return '/'
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    return '/'
  }
}

self.addEventListener('push', (event) => {
  let payload = {}
  if (event.data) {
    try {
      payload = event.data.json()
    } catch {
      // Not JSON: show the text rather than nothing. A push that shows no
      // notification makes Chrome show its own "updated in the background".
      payload = { body: event.data.text() }
    }
  }
  if (!payload || typeof payload !== 'object') payload = {}

  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: ICON,
    data: { url: safePath(payload.url) },
  }
  if (typeof payload.tag === 'string' && payload.tag) {
    // A newer notification with the same tag replaces the older one; renotify
    // makes the phone ring again instead of swapping the text silently.
    // Chrome rejects renotify without a tag, hence inside this if.
    options.tag = payload.tag
    options.renotify = true
  }
  const title = typeof payload.title === 'string' && payload.title ? payload.title : DEFAULT_TITLE
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = safePath(event.notification.data && event.notification.data.url)
  event.waitUntil(openApp(path))
})

/** Bring an open LPM window to the front on `path`, or open one there. */
async function openApp(path) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  // A tab or the installed app's window — not LPM framed inside another page.
  const candidates = windows.filter((c) => c.frameType !== 'nested')
  const client =
    candidates.find((c) => c.focused) ||
    candidates.find((c) => c.visibilityState === 'visible') ||
    candidates[0]
  if (!client) {
    await self.clients.openWindow(path)
    return
  }

  let target = client
  try {
    target = (await client.focus()) || client
  } catch {
    // focus() can be refused (the click's activation already spent): still
    // take that window to the right screen.
  }
  if (await askAppToNavigate(target, path)) return
  // No answer: a tab still running a build from before this worker, or a page
  // that isn't the app. A full navigation then; navigate() only works on a
  // page this worker controls, so a new window as the last resort.
  try {
    if (await target.navigate(path)) return
  } catch {
    // Not controlled by this worker.
  }
  await self.clients.openWindow(path)
}

/** Ask the app to route itself (react-router, no reload: the member keeps
 *  whatever was on screen); true once it confirms on the channel. */
function askAppToNavigate(client, path) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    // Either way the port is closed: a late answer has nobody left to tell.
    const settle = (answered) => {
      clearTimeout(timer)
      channel.port1.close()
      resolve(answered)
    }
    const timer = setTimeout(() => settle(false), 1500)
    channel.port1.onmessage = () => settle(true)
    try {
      client.postMessage({ type: NAVIGATE, url: path }, [channel.port2])
    } catch {
      settle(false)
    }
  })
}

// No `pushsubscriptionchange` handler: re-registering a rotated subscription
// needs the member's session, which a worker can't read (it's in the page's
// localStorage). The app re-sends the device's subscription once per launch
// instead (syncPushSubscription in src/lib/push.ts).

self.addEventListener('fetch', (event) => {
  // Navigation fallback ONLY when the network is genuinely unreachable.
  // Online navigations go straight to the network and are never cached.
  if (event.request.mode === 'navigate' && event.request.method === 'GET') {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const fallback = await caches.match(OFFLINE_URL)
        return fallback || Response.error()
      }),
    )
    return
  }

  if (event.request.method !== 'POST') return
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || url.pathname !== '/share-chat') return

  event.respondWith((async () => {
    try {
      const form = await event.request.formData()
      const photo = form.get('photo')
      const meta = {
        title: typeof form.get('title') === 'string' ? form.get('title') : '',
        text: typeof form.get('text') === 'string' ? form.get('text') : '',
        url: typeof form.get('url') === 'string' ? form.get('url') : '',
        filename: photo && typeof photo === 'object' && 'name' in photo ? photo.name : '',
        type: photo && typeof photo === 'object' && 'type' in photo ? photo.type : '',
      }
      const cache = await caches.open(SHARE_CACHE_NAME)
      await cache.put(
        SHARE_META_KEY,
        new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }),
      )
      if (photo && typeof photo === 'object' && typeof photo.arrayBuffer === 'function') {
        const bytes = await photo.arrayBuffer()
        if (bytes.byteLength > 0) {
          await cache.put(
            SHARE_FILE_KEY,
            new Response(bytes, { headers: { 'Content-Type': meta.type || 'image/jpeg' } }),
          )
        }
      }
    } catch {
      // Never leave the user on a dead POST response — fall back to opening chat.
    }
    return Response.redirect('/craving-chat?shared=1', 303)
  })())
})
