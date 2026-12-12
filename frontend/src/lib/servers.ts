// What a game's "connect" box takes, and Steam's join link, for a server typed
// in by an admin (backend router_servers.py stores the address without a port
// and without the brackets around an IPv6).

interface Where {
  address: string
  port: number
}

/** `192.168.1.20:27015`, or `[fe80::1]:27015` for an IPv6. */
export function connectString({ address, port }: Where): string {
  return address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`
}

/** `steam://connect/<address>:<port>[/<password>]`: Steam starts the game and
 *  joins. The password rides as a path segment of a link the browser hands to
 *  Steam on this machine — it never reaches LPM's server or its logs. */
export function steamConnectUrl(server: Where & { password?: string | null }): string {
  const base = `steam://connect/${connectString(server)}`
  return server.password ? `${base}/${encodeURIComponent(server.password)}` : base
}
