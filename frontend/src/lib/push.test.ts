import { describe, it, expect } from 'vitest'
import {
  derivePushState,
  describeIos,
  detectSupport,
  keyMatches,
  ownedByAnother,
  readAnnouncements,
  safeAppPath,
  subscriptionPayload,
  urlBase64ToUint8Array,
  type PushEnvironment,
} from './push'

// The browser half of Web Push: what the Profile card says about a device, and
// the guards around the bytes and URLs that come from the server or a push.

describe('urlBase64ToUint8Array', () => {
  it('decodes a VAPID public key to its 65-byte uncompressed point', () => {
    // The example key of the web-push docs: base64url, no padding.
    const key = urlBase64ToUint8Array('BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U')
    expect(key).toHaveLength(65)
    expect(key[0]).toBe(0x04)
  })

  it('reads the url-safe alphabet, padded or not', () => {
    expect(Array.from(urlBase64ToUint8Array('-_-_'))).toEqual([0xfb, 0xff, 0xbf])
    expect(Array.from(urlBase64ToUint8Array('+/+/'))).toEqual([0xfb, 0xff, 0xbf])
    expect(Array.from(urlBase64ToUint8Array('AQ'))).toEqual([1])
    expect(Array.from(urlBase64ToUint8Array('AQ=='))).toEqual([1])
    expect(Array.from(urlBase64ToUint8Array(' AQID\n'))).toEqual([1, 2, 3])
  })

  it('throws on what is not base64', () => {
    expect(() => urlBase64ToUint8Array('not a key!')).toThrow()
  })
})

describe('keyMatches', () => {
  const key = new Uint8Array([4, 1, 2, 3])
  it('compares the bytes', () => {
    expect(keyMatches(new Uint8Array([4, 1, 2, 3]).buffer, key)).toBe(true)
    expect(keyMatches(new Uint8Array([4, 1, 2, 9]).buffer, key)).toBe(false)
    expect(keyMatches(new Uint8Array([4, 1, 2]).buffer, key)).toBe(false)
  })

  it('gives a browser that hides the key the benefit of the doubt', () => {
    expect(keyMatches(null, key)).toBe(true)
    expect(keyMatches(undefined, key)).toBe(true)
  })
})

describe('describeIos', () => {
  it('reads the version of an iPhone, whatever the browser', () => {
    const safari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1.2 Mobile/15E148 Safari/604.1'
    expect(describeIos(safari, 'iPhone', 5)).toEqual({ ios: true, version: [17, 1] })
    const chrome =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/119.0.6045.109 Mobile/15E148 Safari/604.1'
    expect(describeIos(chrome, 'iPhone', 5)).toEqual({ ios: true, version: [16, 3] })
  })

  it('sees through an iPad passing itself off as a Mac', () => {
    const ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
    expect(describeIos(ua, 'MacIntel', 5)).toEqual({ ios: true, version: [17, 0] })
    // The same user agent on a real Mac, no touch screen.
    expect(describeIos(ua, 'MacIntel', 0)).toEqual({ ios: false, version: null })
  })

  it('leaves Android alone', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
    expect(describeIos(ua, 'Linux armv8l', 5)).toEqual({ ios: false, version: null })
  })
})

const desktopChrome: PushEnvironment = {
  inIframe: false,
  secureContext: true,
  serviceWorker: true,
  pushManager: true,
  notification: true,
  standalone: false,
  ios: { ios: false, version: null },
}
// An iPhone's Safari tab: no PushManager, no Notification.
const iphoneTab: PushEnvironment = {
  ...desktopChrome,
  pushManager: false,
  notification: false,
  ios: { ios: true, version: [17, 1] },
}

describe('detectSupport', () => {
  it('supports a secure, capable, top-level browser', () => {
    expect(detectSupport(desktopChrome)).toBe('supported')
  })

  it('stays out of the desktop app, even over http', () => {
    expect(detectSupport({ ...desktopChrome, inIframe: true, secureContext: false })).toBe('desktop-app')
  })

  it('explains plain http before anything else', () => {
    expect(detectSupport({ ...desktopChrome, secureContext: false, serviceWorker: false })).toBe('insecure')
    expect(detectSupport({ ...iphoneTab, secureContext: false })).toBe('insecure')
  })

  it('asks an iPhone to go through the home screen first', () => {
    expect(detectSupport(iphoneTab)).toBe('ios-install')
    // Installed: judged on its APIs like any browser.
    expect(detectSupport({ ...iphoneTab, standalone: true, pushManager: true, notification: true })).toBe('supported')
  })

  it('tells an iPhone below 16.4 that installing will not help', () => {
    expect(detectSupport({ ...iphoneTab, ios: { ios: true, version: [16, 3] } })).toBe('ios-old')
    expect(detectSupport({ ...iphoneTab, ios: { ios: true, version: [15, 8] }, standalone: true })).toBe('ios-old')
    expect(detectSupport({ ...iphoneTab, ios: { ios: true, version: [16, 4] } })).toBe('ios-install')
    // Version unknown: assume a recent one.
    expect(detectSupport({ ...iphoneTab, ios: { ios: true, version: null } })).toBe('ios-install')
  })

  it('calls a browser without the APIs unsupported', () => {
    expect(detectSupport({ ...desktopChrome, pushManager: false })).toBe('unsupported')
    expect(detectSupport({ ...desktopChrome, serviceWorker: false })).toBe('unsupported')
    expect(detectSupport({ ...desktopChrome, notification: false })).toBe('unsupported')
  })
})

describe('derivePushState', () => {
  const base = { serverEnabled: true, support: 'supported' as const, permission: 'default' as NotificationPermission, subscribed: false }

  it('puts the admin switch first', () => {
    expect(derivePushState({ ...base, serverEnabled: false, subscribed: true, permission: 'granted' })).toBe('disabled')
    expect(derivePushState({ ...base, serverEnabled: false, support: 'insecure' })).toBe('disabled')
  })

  it('passes a device limitation through', () => {
    expect(derivePushState({ ...base, support: 'ios-install' })).toBe('ios-install')
    expect(derivePushState({ ...base, support: 'desktop-app' })).toBe('desktop-app')
  })

  it('reports a blocked permission', () => {
    expect(derivePushState({ ...base, permission: 'denied', subscribed: true })).toBe('denied')
  })

  it('is on only with a subscription and the permission', () => {
    expect(derivePushState({ ...base, permission: 'granted', subscribed: true })).toBe('on')
    expect(derivePushState({ ...base, permission: 'granted', subscribed: false })).toBe('off')
    // Permission reset after subscribing: the subscription is dead.
    expect(derivePushState({ ...base, permission: 'default', subscribed: true })).toBe('off')
  })
})

describe('safeAppPath', () => {
  const origin = 'https://lan.example.org'

  it('keeps a path inside the app, query and fragment included', () => {
    expect(safeAppPath('/events/3', origin)).toBe('/events/3')
    expect(safeAppPath('/tournaments/2/bracket?match=5#m5', origin)).toBe('/tournaments/2/bracket?match=5#m5')
    expect(safeAppPath('/a/../profile', origin)).toBe('/profile')
  })

  it('refuses anything that would leave the app', () => {
    for (const url of [
      'https://evil.example',
      '//evil.example/x',
      '/\\evil.example',
      '/\t/evil.example',
      'javascript:alert(1)',
      'events/3',
      '',
      null,
      42,
      { url: '/x' },
    ]) {
      expect(safeAppPath(url, origin), String(url)).toBeNull()
    }
  })
})

describe('readAnnouncements', () => {
  const stored = JSON.stringify({ endpoint: 'https://push.example/abc', userId: 7, announcements: true })

  it('returns the choice stored for this endpoint and member', () => {
    expect(readAnnouncements(stored, 'https://push.example/abc', 7)).toBe(true)
  })

  it('defaults to off for anyone or anything else', () => {
    expect(readAnnouncements(stored, 'https://push.example/abc', 8)).toBe(false)
    expect(readAnnouncements(stored, 'https://push.example/other', 7)).toBe(false)
    expect(readAnnouncements(null, 'https://push.example/abc', 7)).toBe(false)
    expect(readAnnouncements('{not json', 'https://push.example/abc', 7)).toBe(false)
    expect(readAnnouncements(JSON.stringify({ endpoint: 'https://push.example/abc', userId: 7, announcements: 'yes' }), 'https://push.example/abc', 7)).toBe(false)
  })
})

describe('ownedByAnother', () => {
  const stored = JSON.stringify({ endpoint: 'https://push.example/abc', userId: 7, announcements: false })

  it("spots a subscription another member turned on (their session expired here)", () => {
    expect(ownedByAnother(stored, 'https://push.example/abc', 8)).toBe(true)
  })

  it('is false for its owner, another endpoint, or no usable record', () => {
    expect(ownedByAnother(stored, 'https://push.example/abc', 7)).toBe(false)
    expect(ownedByAnother(stored, 'https://push.example/other', 8)).toBe(false)
    expect(ownedByAnother(null, 'https://push.example/abc', 8)).toBe(false)
    expect(ownedByAnother('{not json', 'https://push.example/abc', 8)).toBe(false)
    expect(ownedByAnother(JSON.stringify({ endpoint: 'https://push.example/abc' }), 'https://push.example/abc', 8)).toBe(false)
  })
})

describe('subscriptionPayload', () => {
  it('is the body of POST /push/subscriptions', () => {
    const json = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', expirationTime: null, keys: { p256dh: 'BPk', auth: 'au' } }
    expect(subscriptionPayload(json, true)).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      keys: { p256dh: 'BPk', auth: 'au' },
      announcements: true,
    })
  })

  it('refuses a subscription the server could not encrypt for', () => {
    expect(() => subscriptionPayload({ endpoint: 'https://x', keys: { p256dh: 'BPk' } }, false)).toThrow()
    expect(() => subscriptionPayload({ keys: { p256dh: 'BPk', auth: 'au' } }, false)).toThrow()
  })
})
