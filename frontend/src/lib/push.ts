import { pushApi } from './api'
import { isApiStatus } from './apiError'
import type { PushSubscriptionInput } from '../types'

// Web Push on this device (piste M of the 1.6.0 roadmap): the browser half of
// backend/router_push.py, with public/sw.js showing the notifications.
//
// The pitfalls that shape this file:
// - service workers and push need a secure context: https, or localhost. A
//   crew reaching LPM at http://<lan-ip> gets the plain web app, no prompt;
// - an iPhone only gets web push once LPM is added to the home screen, on
//   iOS 16.4 or later: a Safari tab has no PushManager at all;
// - the desktop app loads this app in an iframe and has its own native
//   notifications (desktopBridge.ts): nothing is registered there;
// - the permission prompt must come from a tap (Safari ignores it otherwise),
//   so nothing may be awaited before Notification.requestPermission().

export const SW_URL = '/sw.js'
/** The message public/sw.js posts when a notification is tapped. */
export const PUSH_NAVIGATE = 'lpm-push-navigate'
/** This device's "crew announcements" choice. The server has no read route
 *  for subscriptions, so the browser remembers what it last sent. */
const ANNOUNCEMENTS_KEY = 'lpm-push-announcements'
const SW_READY_TIMEOUT_MS = 10_000

// ── Pure helpers (lib/push.test.ts) ──────────────────────────────────────────

/** A VAPID key as the server sends it (base64url, padded or not) to the bytes
 *  pushManager.subscribe() wants. Throws on anything that isn't base64. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/** False only when the subscription is known to use another key — the server
 *  regenerated its VAPID keys (data/ wiped), so it can't push to it any more.
 *  A browser that doesn't expose the key gets the benefit of the doubt. */
export function keyMatches(current: ArrayBuffer | null | undefined, expected: Uint8Array): boolean {
  if (!current) return true
  const bytes = new Uint8Array(current)
  return bytes.length === expected.length && bytes.every((b, i) => b === expected[i])
}

export interface IosInfo {
  ios: boolean
  /** [major, minor], or null when the user agent doesn't say. */
  version: [number, number] | null
}

/** iPhone, iPod, and iPad — which since iPadOS 13 claims to be a Mac, and
 *  only gives itself away by its touch screen. */
export function describeIos(userAgent: string, platform: string, maxTouchPoints: number): IosInfo {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
  if (!ios) return { ios: false, version: null }
  // "CPU iPhone OS 17_1_2" on an iPhone; the iPad's desktop user agent only
  // has Safari's "Version/17.1", which follows the iOS version.
  const match = /OS (\d+)_(\d+)/.exec(userAgent) ?? /Version\/(\d+)\.(\d+)/.exec(userAgent)
  return { ios, version: match ? [Number(match[1]), Number(match[2])] : null }
}

export interface PushEnvironment {
  /** Inside a frame: the desktop app's iframe. */
  inIframe: boolean
  secureContext: boolean
  serviceWorker: boolean
  pushManager: boolean
  notification: boolean
  /** Launched from the home screen (an installed app). */
  standalone: boolean
  ios: IosInfo
}

/** Why this device can't do push, or 'supported'. */
export type PushSupport = 'desktop-app' | 'insecure' | 'ios-old' | 'ios-install' | 'unsupported' | 'supported'

export function detectSupport(env: PushEnvironment): PushSupport {
  if (env.inIframe) return 'desktop-app'
  if (!env.secureContext) return 'insecure'
  if (env.ios.ios) {
    const v = env.ios.version
    if (v && (v[0] < 16 || (v[0] === 16 && v[1] < 4))) return 'ios-old'
    // Checked before the APIs: a Safari tab has none of them, and "add it to
    // the home screen" is the answer there, not "unsupported browser".
    if (!env.standalone) return 'ios-install'
  }
  if (!env.serviceWorker || !env.pushManager || !env.notification) return 'unsupported'
  return 'supported'
}

/** What the Profile card shows. Everything but 'off' and 'on' is a reason. */
export type PushState = Exclude<PushSupport, 'supported'> | 'disabled' | 'denied' | 'off' | 'on'

export function derivePushState(input: {
  /** The admin's push_enabled, from GET /push/public-key. */
  serverEnabled: boolean
  support: PushSupport
  permission: NotificationPermission | null
  subscribed: boolean
}): PushState {
  if (!input.serverEnabled) return 'disabled'
  if (input.support !== 'supported') return input.support
  if (input.permission === 'denied') return 'denied'
  // A subscription left over after the permission was reset is dead.
  return input.subscribed && input.permission === 'granted' ? 'on' : 'off'
}

/** A path inside this app, or null: a notification (or a message claiming to
 *  come from one) never navigates anywhere else. Same rule as sw.js's safePath. */
export function safeAppPath(url: unknown, origin: string): string | null {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return null
  try {
    // The origin check is the real guard: the URL parser turns "/\evil.com"
    // into a protocol-relative URL to another host.
    const parsed = new URL(url, origin)
    if (parsed.origin !== origin) return null
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    return null
  }
}

/** The announcements choice stored for this endpoint *and* this member: on a
 *  shared device, the next person to sign in doesn't inherit it. */
export function readAnnouncements(raw: string | null, endpoint: string, userId: number): boolean {
  if (!raw) return false
  try {
    const stored = JSON.parse(raw) as { endpoint?: unknown; userId?: unknown; announcements?: unknown }
    return stored.endpoint === endpoint && stored.userId === userId && stored.announcements === true
  } catch {
    return false
  }
}

/** True when this endpoint was last turned on by another member: their
 *  session ended without a logout (it expired) and someone else signed in.
 *  No record (storage cleared) isn't proof of anything: false. */
export function ownedByAnother(raw: string | null, endpoint: string, userId: number): boolean {
  if (!raw) return false
  try {
    const stored = JSON.parse(raw) as { endpoint?: unknown; userId?: unknown }
    return stored.endpoint === endpoint && typeof stored.userId === 'number' && stored.userId !== userId
  } catch {
    return false
  }
}

/** The POST body for a browser subscription. Throws if the browser left the
 *  keys out (the server can't encrypt without them). */
export function subscriptionPayload(json: PushSubscriptionJSON, announcements: boolean): PushSubscriptionInput {
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!json.endpoint || !p256dh || !auth) throw new Error('push subscription without endpoint or keys')
  return { endpoint: json.endpoint, keys: { p256dh, auth }, announcements }
}

// ── Browser side ─────────────────────────────────────────────────────────────

export function currentEnvironment(): PushEnvironment {
  return {
    inIframe: window.top !== window.self,
    secureContext: window.isSecureContext,
    serviceWorker: 'serviceWorker' in navigator,
    pushManager: 'PushManager' in window,
    notification: 'Notification' in window,
    standalone:
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    ios: describeIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0),
  }
}

/** main.tsx, once. Registered for everyone who can have it, push on or off:
 *  it makes LPM installable, and it costs nothing at page load (no fetch
 *  handler, so browsers don't start it for requests). */
export function registerServiceWorker(): void {
  const env = currentEnvironment()
  if (env.inIframe || !env.secureContext || !env.serviceWorker) return
  const register = () => {
    navigator.serviceWorker.register(SW_URL).catch((e) => {
      // Background, nobody to tell: the Profile card registers again (and
      // reports the failure) when someone turns notifications on.
      console.warn('[push] service worker registration failed', e)
    })
  }
  // After the load: on a phone, the app's own first requests come first.
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

/** The registration with an active worker — subscribe() refuses without one.
 *  register() returns the existing registration when there is one. */
async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(SW_URL)
  if (registration.active) return registration
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('service worker not ready')), SW_READY_TIMEOUT_MS)
  })
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** This browser's subscription, without registering anything (getRegistration
 *  answers at once; `ready` would wait for ever when nothing is registered). */
async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  return (await registration?.pushManager.getSubscription()) ?? null
}

function storeAnnouncements(endpoint: string, userId: number, announcements: boolean) {
  localStorage.setItem(ANNOUNCEMENTS_KEY, JSON.stringify({ endpoint, userId, announcements }))
}

function clearAnnouncements() {
  localStorage.removeItem(ANNOUNCEMENTS_KEY)
}

export interface PushDevice {
  state: PushState
  publicKey: string | null
  /** This device's subscription while `state` is 'on'. */
  endpoint: string | null
  announcements: boolean
}

/** GET /push/public-key; a server without the push routes (older than 1.6.0)
 *  answers 404, which means the same as the switch being off. */
async function serverPushConfig(): Promise<{ publicKey: string | null; enabled: boolean }> {
  try {
    const { public_key: publicKey, enabled } = await pushApi.publicKey()
    return { publicKey: publicKey || null, enabled: enabled === true }
  } catch (e) {
    if (isApiStatus(e, 404)) return { publicKey: null, enabled: false }
    throw e
  }
}

/** The Profile card's read: the server's switch and key, and this browser. */
export async function loadPushDevice(userId: number): Promise<PushDevice> {
  const { publicKey, enabled } = await serverPushConfig()
  const support = detectSupport(currentEnvironment())
  let permission: NotificationPermission | null = null
  let endpoint: string | null = null
  if (enabled && support === 'supported') {
    permission = Notification.permission
    const subscription = await currentSubscription()
    // One made with keys the server no longer has, or by another member,
    // reads as off: turning it on again makes it this member's (enablePush).
    if (
      subscription &&
      (!publicKey || keyMatches(subscription.options.applicationServerKey, urlBase64ToUint8Array(publicKey))) &&
      !ownedByAnother(localStorage.getItem(ANNOUNCEMENTS_KEY), subscription.endpoint, userId)
    ) {
      endpoint = subscription.endpoint
    }
  }
  const state = derivePushState({ serverEnabled: enabled, support, permission, subscribed: endpoint !== null })
  return {
    state,
    publicKey,
    endpoint: state === 'on' ? endpoint : null,
    announcements: state === 'on' && endpoint ? readAnnouncements(localStorage.getItem(ANNOUNCEMENTS_KEY), endpoint, userId) : false,
  }
}

export type EnableResult =
  | { outcome: 'on'; endpoint: string; announcements: boolean }
  /** Blocked, now or earlier: only the browser's site settings can undo it. */
  | { outcome: 'denied' }
  /** The prompt was closed without an answer: asking again is allowed. */
  | { outcome: 'dismissed' }

/** Turn notifications on for this device. Call straight from the tap. */
export async function enablePush(publicKey: string, userId: number): Promise<EnableResult> {
  // First, before any await: Safari only shows the prompt during a user gesture.
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return { outcome: 'denied' }
  if (permission !== 'granted') return { outcome: 'dismissed' }

  const key = urlBase64ToUint8Array(publicKey)
  const registration = await activeRegistration()
  let subscription = await registration.pushManager.getSubscription()
  if (subscription && !keyMatches(subscription.options.applicationServerKey, key)) {
    // Made with keys the server no longer has: subscribe() would reject the
    // new key while it exists.
    await subscription.unsubscribe()
    subscription = null
  }
  const reused = subscription !== null
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  }
  // A device turned back on keeps its choice; a new one starts without the
  // announcements (the server's default too), which the member opts into.
  const announcements = reused
    ? readAnnouncements(localStorage.getItem(ANNOUNCEMENTS_KEY), subscription.endpoint, userId)
    : false
  try {
    await pushApi.subscribe(subscriptionPayload(subscription.toJSON(), announcements))
  } catch (e) {
    // The server doesn't know this device: don't leave a browser subscription
    // behind that nothing will ever push to. The caller reports `e`.
    await subscription.unsubscribe().catch((err) => console.warn('[push] unsubscribe after a failed POST', err))
    throw e
  }
  storeAnnouncements(subscription.endpoint, userId, announcements)
  return { outcome: 'on', endpoint: subscription.endpoint, announcements }
}

/** Turn notifications off for this device: tell the server, then drop the
 *  browser's subscription. `token` only for a logout (see pushApi.unsubscribe). */
export async function disablePush(token?: string): Promise<void> {
  const subscription = await currentSubscription()
  if (!subscription) {
    clearAnnouncements()
    return
  }
  try {
    await pushApi.unsubscribe(subscription.endpoint, token)
  } catch (e) {
    // Not a failure for the member: the unsubscribe() below is what stops the
    // notifications, and the server drops the endpoint at its next push (the
    // push service answers 404/410). A 404 here is also "push was switched off".
    console.warn('[push] the server did not take the unsubscribe', e)
  }
  await subscription.unsubscribe()
  clearAnnouncements()
}

/** The "Crew announcements" switch for this device. */
export async function setAnnouncements(endpoint: string, userId: number, announcements: boolean): Promise<void> {
  await pushApi.setAnnouncements(endpoint, announcements)
  storeAnnouncements(endpoint, userId, announcements)
}

let syncedUserId: number | null = null

/**
 * Once per launch and member: send this device's subscription again. It is
 * what keeps the server's copy right when the browser rotated the
 * subscription (sw.js can't, it has no session) or when the server dropped
 * it (deactivation, the cap of 10 per member). Dropped instead: one turned on
 * by another member whose session expired on this device (the next one to
 * sign in doesn't inherit it, same as after a logout), and one made with keys
 * the server no longer has. The Profile card then offers to turn them on.
 */
export async function syncPushSubscription(userId: number): Promise<void> {
  if (syncedUserId === userId) return
  syncedUserId = userId
  if (detectSupport(currentEnvironment()) !== 'supported' || Notification.permission !== 'granted') return
  const subscription = await currentSubscription()
  if (!subscription) return
  if (ownedByAnother(localStorage.getItem(ANNOUNCEMENTS_KEY), subscription.endpoint, userId)) {
    // No DELETE: the server only lets its owner remove it. It goes at the
    // owner's next push, when the push service answers 410.
    await subscription.unsubscribe()
    clearAnnouncements()
    return
  }
  const { publicKey, enabled } = await serverPushConfig()
  if (!enabled) return
  if (publicKey && !keyMatches(subscription.options.applicationServerKey, urlBase64ToUint8Array(publicKey))) {
    await subscription.unsubscribe()
    clearAnnouncements()
    return
  }
  const announcements = readAnnouncements(localStorage.getItem(ANNOUNCEMENTS_KEY), subscription.endpoint, userId)
  await pushApi.subscribe(subscriptionPayload(subscription.toJSON(), announcements))
  storeAnnouncements(subscription.endpoint, userId, announcements)
}

/**
 * On sign-out: this device stops receiving the account's notifications (they
 * can name events, matches, money). Takes the token read *before* the logout
 * removed it. The next sign-in starts with notifications off on this device.
 */
export async function releasePushOnLogout(token: string | null): Promise<void> {
  syncedUserId = null
  if (!token || detectSupport(currentEnvironment()) !== 'supported') return
  await disablePush(token)
}

/** Route the app when a notification is tapped while it is open: sw.js posts
 *  the path, `go` (react-router's navigate) takes it there without a reload,
 *  and the reply on the port tells sw.js not to reload the page itself. */
export function listenForPushNavigation(go: (path: string) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null
    if (!data || data.type !== PUSH_NAVIGATE) return
    const path = safeAppPath(data.url, window.location.origin)
    if (!path) return
    go(path)
    event.ports[0]?.postMessage('ok')
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}
