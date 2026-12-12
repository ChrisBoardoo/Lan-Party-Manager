// A minimal WebSocket stand-in for the hook tests: enough to drive
// connect/message/close without a real socket. `instances` keeps every socket
// a test created, in order; install it with `vi.stubGlobal('WebSocket', MockWebSocket)`.
export class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: MockWebSocket[] = []

  readyState = MockWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  sent: string[] = []

  constructor(public url: string) {
    MockWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  // A real close always carries a CloseEvent with a code (1000 = normal);
  // 4401 is the server refusing the token. Closing twice fires once, like a
  // real socket.
  close(code = 1000) {
    if (this.readyState === MockWebSocket.CLOSED) return
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.({ code })
  }

  // Test helpers — not part of the real WebSocket API.
  open() {
    this.readyState = MockWebSocket.OPEN
    this.onopen?.()
  }

  emitMessage(data: unknown) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }

  /** The server going away (a backend restart): the close a browser reports
   *  when the connection drops without a close frame. */
  drop() {
    this.close(1006)
  }
}

export function lastSocket(): MockWebSocket {
  const socket = MockWebSocket.instances[MockWebSocket.instances.length - 1]
  if (!socket) throw new Error('no WebSocket was constructed')
  return socket
}

/** Sockets the code under test hasn't closed (nor seen closed). */
export function liveSockets(urlPart = ''): MockWebSocket[] {
  return MockWebSocket.instances.filter((s) => s.readyState !== MockWebSocket.CLOSED && s.url.includes(urlPart))
}
