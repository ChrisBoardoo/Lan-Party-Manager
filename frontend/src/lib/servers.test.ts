import { describe, it, expect } from 'vitest'
import { connectString, steamConnectUrl } from './servers'

// What a game's connect box takes, and Steam's join link, for a server stored
// as address + port (router_servers.py strips an IPv6's brackets).

describe('connectString', () => {
  it('joins an IPv4 or a host name and its port', () => {
    expect(connectString({ address: '192.168.1.20', port: 27015 })).toBe('192.168.1.20:27015')
    expect(connectString({ address: 'csm.local', port: 27016 })).toBe('csm.local:27016')
  })

  it('puts an IPv6 back in brackets', () => {
    expect(connectString({ address: 'fe80::1', port: 27015 })).toBe('[fe80::1]:27015')
  })
})

describe('steamConnectUrl', () => {
  it('builds the join link, with the password as its last segment', () => {
    expect(steamConnectUrl({ address: '192.168.1.20', port: 27015 })).toBe('steam://connect/192.168.1.20:27015')
    expect(steamConnectUrl({ address: '192.168.1.20', port: 27015, password: null })).toBe(
      'steam://connect/192.168.1.20:27015',
    )
    expect(steamConnectUrl({ address: '192.168.1.20', port: 27015, password: 'gg wp/42' })).toBe(
      'steam://connect/192.168.1.20:27015/gg%20wp%2F42',
    )
  })
})
