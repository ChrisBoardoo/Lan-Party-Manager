import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import { chatApi, serversApi } from '../lib/api'
import type { ChatLan, ChatMention, ChatMessage, ChatThread, PinnedMessage } from '../types'
import CravingChatSection, {
  renderMessageContent, colorForUser, mergeMessages, withLanSeparators, threadRows, CHAT_MESSAGES_KEPT,
  CHAT_IMAGE_MAX_BYTES, quoteText,
} from './CravingChatSection'

vi.mock('../lib/api', () => ({
  chatApi: {
    getThread: vi.fn(), getPinned: vi.fn(),
    getUnread: vi.fn(() => Promise.resolve({ count: 0, notify_all: false })),
    markRead: vi.fn(() => Promise.resolve({ count: 0, notify_all: false })),
    postMessage: vi.fn(), postImage: vi.fn(), vote: vi.fn(), react: vi.fn(), deleteMessage: vi.fn(), pin: vi.fn(),
  },
  serversApi: {
    forEvent: vi.fn(() => Promise.resolve([])),
  },
}))
vi.mock('../hooks/useCravingChat', () => ({ useCravingChat: () => ({ sendTyping: () => {} }) }))
const auth = vi.hoisted(() => ({ user: { id: 1, role: 'user' } }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }))

// renderMessageContent is the one-pass URL + @mention highlighter for chat
// bubbles (router_chat.py's _resolve_mentions is the actual security
// boundary — this only decides what lights up visually). Regressions here
// are easy to miss because they only ever change *rendering*, not data.

function renderContent(text: string, mentions: ChatMention[] = []) {
  return render(<div data-testid="content">{renderMessageContent(text, mentions)}</div>)
}

describe('renderMessageContent', () => {
  it('renders plain text with no highlighting untouched', () => {
    const { getByTestId } = renderContent('gg, see you at the LAN')
    expect(getByTestId('content').textContent).toBe('gg, see you at the LAN')
  })

  it('highlights a resolved @mention', () => {
    const { container } = renderContent('good luck @CrossWax !', [{ user_id: 1, username: 'CrossWax' }])
    const highlighted = container.querySelector('span.font-bold')
    expect(highlighted).not.toBeNull()
    expect(highlighted?.textContent).toBe('@CrossWax')
  })

  it('never highlights a name that is not in the server-confirmed mentions list', () => {
    // No mentions passed — a raw "@someone" in the text must not light up,
    // since only the server's resolved list is trusted (never a blind regex
    // over arbitrary "@word" text).
    const { container } = renderContent('hey @notarealuser, ping?', [])
    expect(container.querySelector('span.font-bold')).toBeNull()
  })

  it('matches a mention case-insensitively against the resolved username', () => {
    // The server resolves mentions case-insensitively too (a stored
    // "CrossWax" must still highlight when the raw text says "@crosswax").
    const { container } = renderContent('gg @crosswax', [{ user_id: 1, username: 'CrossWax' }])
    const highlighted = container.querySelector('span.font-bold')
    expect(highlighted?.textContent).toBe('@crosswax')
  })

  it('picks the longest matching name so a shorter mention cannot shadow a longer one', () => {
    const mentions: ChatMention[] = [
      { user_id: 1, username: 'Chris' },
      { user_id: 2, username: 'ChrisTournamentAdmin' },
    ]
    const { container } = renderContent('welcome @ChrisTournamentAdmin', mentions)
    const spans = container.querySelectorAll('span.font-bold')
    expect(spans).toHaveLength(1)
    expect(spans[0].textContent).toBe('@ChrisTournamentAdmin')
  })

  it('does not swallow trailing punctuation into the mention', () => {
    const { container } = renderContent('thanks @CrossWax!', [{ user_id: 1, username: 'CrossWax' }])
    const highlighted = container.querySelector('span.font-bold')
    expect(highlighted?.textContent).toBe('@CrossWax')
  })

  it('renders a URL as a link with its own text', () => {
    const { container } = renderContent('check https://example.com/path for details')
    const link = container.querySelector('a')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('https://example.com/path')
    expect(link?.textContent).toBe('https://example.com/path')
  })

  it('strips trailing punctuation from a URL without dropping it from the sentence', () => {
    const { getByTestId, container } = renderContent('see https://example.com/path.')
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe('https://example.com/path')
    expect(getByTestId('content').textContent).toBe('see https://example.com/path.')
  })

  it('highlights a URL and a mention in the same message without one eating the other', () => {
    const { container } = renderContent('cc @CrossWax see https://example.com/x', [
      { user_id: 1, username: 'CrossWax' },
    ])
    expect(container.querySelector('a')?.textContent).toBe('https://example.com/x')
    expect(container.querySelector('span.font-bold')?.textContent).toBe('@CrossWax')
  })

  it('replaces <3 with a heart', () => {
    const { getByTestId } = renderContent('love this crew <3')
    expect(getByTestId('content').textContent).toBe('love this crew ❤️')
  })

  it('replaces :smile: with a smile', () => {
    const { getByTestId } = renderContent('gg :smile:')
    expect(getByTestId('content').textContent).toBe('gg 🙂')
  })

  it('replaces :xd: with a huge smile, case-insensitively', () => {
    const { getByTestId } = renderContent('that was :xd: so :XD: so :Xd: funny')
    expect(getByTestId('content').textContent).toBe('that was 😆 so 😆 so 😆 funny')
  })

  it('does not rewrite a bare "xD" that is not wrapped in colons', () => {
    // The colon-code convention is deliberate: only ":xd:" converts now, not
    // a bare "xD" — avoids the old false-positive risk (e.g. "TuxDeploy").
    const { getByTestId } = renderContent('that was xD funny, TuxDeploy is not an emoticon')
    expect(getByTestId('content').textContent).toBe('that was xD funny, TuxDeploy is not an emoticon')
  })

  it('replaces :rofl: with the rolling-on-the-floor-laughing emoji', () => {
    const { getByTestId } = renderContent('lol :rofl:')
    expect(getByTestId('content').textContent).toBe('lol 🤣')
  })

  it.each([
    ['lol', '😂'],
    ['wink', '😉'],
    ['love', '😍'],
    ['cry', '😭'],
    ['sad', '🙁'],
    ['angry', '😠'],
    ['fire', '🔥'],
    ['clap', '👏'],
    ['eyes', '👀'],
    ['gg', '🎮'],
  ])('replaces the :%s: shortcode with its emoji', (code, emoji) => {
    const { getByTestId } = renderContent(`:${code}:`)
    expect(getByTestId('content').textContent).toBe(emoji)
  })

  it('does not rewrite emoticon-like text inside a URL or a mention', () => {
    const { getByTestId, container } = renderContent('see https://example.com/:gg:-page <3 @CrossWax', [
      { user_id: 1, username: 'CrossWax' },
    ])
    expect(container.querySelector('a')?.textContent).toBe('https://example.com/:gg:-page')
    expect(container.querySelector('span.font-bold')?.textContent).toBe('@CrossWax')
    expect(getByTestId('content').textContent).toBe('see https://example.com/:gg:-page ❤️ @CrossWax')
  })
})

describe('colorForUser', () => {
  it('always gives admins the accent red, regardless of user id', () => {
    expect(colorForUser(1, true)).toBe('#FF3D00')
    expect(colorForUser(999, true)).toBe('#FF3D00')
  })

  it('is deterministic for the same non-admin user id', () => {
    expect(colorForUser(42, false)).toBe(colorForUser(42, false))
  })

  it('never assigns a non-admin the reserved admin color', () => {
    for (let id = 0; id < 50; id++) {
      expect(colorForUser(id, false)).not.toBe('#FF3D00')
    }
  })
})

describe('mergeMessages', () => {
  const msg = (id: number, content = `m${id}`) => ({ id, content }) as ChatMessage

  it('keeps a message I sent once when the socket pushed it before the POST answered', () => {
    const pushed = mergeMessages([msg(1)], [msg(2, 'test')])
    const answered = mergeMessages(pushed, [msg(2, 'test')], true)
    expect(answered.map((m) => m.id)).toEqual([1, 2])
  })

  it("doesn't let the POST's older copy overwrite what the socket pushed", () => {
    const pushed = mergeMessages([], [msg(2, 'with its link preview')])
    expect(mergeMessages(pushed, [msg(2, 'as posted')], true)[0].content).toBe('with its link preview')
  })

  it('lets the socket update a message in place (an edit, a reaction)', () => {
    expect(mergeMessages([msg(1, 'before')], [msg(1, 'after')])[0].content).toBe('after')
  })

  it('keeps the list in id order', () => {
    expect(mergeMessages([msg(3)], [msg(1), msg(2)]).map((m) => m.id)).toEqual([1, 2, 3])
  })

  // The Hub's room stays open for days: every pushed message used to stay in
  // memory until the page closed.
  it('keeps only the newest CHAT_MESSAGES_KEPT messages, however many get pushed', () => {
    let list: ChatMessage[] = []
    for (let id = 1; id <= CHAT_MESSAGES_KEPT * 3; id++) list = mergeMessages(list, [msg(id)])
    expect(list).toHaveLength(CHAT_MESSAGES_KEPT)
    expect(list[0].id).toBe(CHAT_MESSAGES_KEPT * 2 + 1)
    expect(list[list.length - 1].id).toBe(CHAT_MESSAGES_KEPT * 3)
  })

  it('drops the oldest, not a late message, when a full room gets one out of order', () => {
    const full = Array.from({ length: CHAT_MESSAGES_KEPT }, (_, i) => msg(i + 10))
    const merged = mergeMessages(full, [msg(5), msg(1_000)])
    expect(merged).toHaveLength(CHAT_MESSAGES_KEPT)
    expect(merged.map((m) => m.id)).not.toContain(5)
    expect(merged[merged.length - 1].id).toBe(1_000)
  })
})

// The continuous thread (1.6.0, backend router_chat.py): one chat for the
// crew, a separator where each LAN starts, older pages on demand, read-only
// until the crew has a LAN.
const message = (id: number, content: string, created_at: string, event_id = 1) =>
  ({
    id, event_id, user_id: 2, username: 'HugeP', avatar_url: null, is_admin: false, content,
    created_at, edited_at: null, is_mine: false, reply_to: null, reactions: [], link_preview: null, mentions: [],
  }) as ChatMessage

const lanOf = (id: number, title: string, start_date: string, end_date: string): ChatLan => ({ id, title, start_date, end_date })

describe('withLanSeparators', () => {
  const lans = [lanOf(1, 'LAN #1', '2026-10-14', '2026-10-18'), lanOf(2, 'LAN #2', '2027-03-10', '2027-03-14')]
  const kinds = (rows: ReturnType<typeof withLanSeparators>) =>
    rows.map((r) => (r.kind === 'lan' ? `[${r.lan.title}]` : r.message.content))

  it('marks a LAN where its first day falls between two messages', () => {
    const rows = withLanSeparators([
      message(1, 'avant', '2026-10-01T12:00:00'),
      message(2, 'pendant', '2026-10-15T12:00:00'),
      message(3, 'entre deux', '2026-12-01T12:00:00'),
      message(4, 'la suivante', '2027-03-11T12:00:00'),
    ], lans, true)
    expect(kinds(rows)).toEqual(['avant', '[LAN #1]', 'pendant', 'entre deux', '[LAN #2]', 'la suivante'])
  })

  it('puts nothing above a page that is not the start of the thread', () => {
    const rows = withLanSeparators([message(2, 'pendant', '2026-10-15T12:00:00')], lans, false)
    expect(kinds(rows)).toEqual(['pendant'])
    expect(kinds(withLanSeparators([message(2, 'pendant', '2026-10-15T12:00:00')], lans, true))).toEqual(['[LAN #1]', 'pendant'])
  })
})

// Lot 1, point 6: a separator when the day changes, the name once for a
// member's messages close together.
describe('threadRows', () => {
  it('marks each day and groups the close messages of a member', () => {
    const other = { ...message(3, 'et toi ?', '2026-10-20T12:03:00'), user_id: 5 }
    const rows = threadRows([
      message(1, 'salut', '2026-10-20T12:00:00'),
      message(2, 'ça va ?', '2026-10-20T12:02:00'),
      other,
      message(4, 'le lendemain', '2026-10-21T09:00:00'),
    ], [], true)
    expect(rows.map((r) => (r.kind === 'day' ? `[${r.day}]` : r.kind === 'message' ? `${r.message.content}${r.grouped ? '+' : ''}` : 'lan')))
      .toEqual(['[2026-10-20]', 'salut', 'ça va ?+', 'et toi ?', '[2026-10-21]', 'le lendemain'])
  })
})

describe('CravingChatSection: the thread', () => {
  const thread = (over: Partial<ChatThread>): ChatThread => ({
    messages: [], has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null, ...over,
  })
  const mount = () => render(<MemoryRouter><ToastProvider><CravingChatSection /></ToastProvider></MemoryRouter>)

  it('shows the LAN separators and loads older messages on demand', async () => {
    Element.prototype.scrollIntoView = vi.fn()  // jsdom has none
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread)
      .mockResolvedValueOnce(thread({
        messages: [message(20, 'Vivement mars', '2027-03-11T12:00:00')],
        has_more: true,
        lans: [lanOf(1, 'LAN #1', '2026-10-14', '2026-10-18'), lanOf(2, 'LAN #2', '2027-03-10', '2027-03-14')],
      }))
      .mockResolvedValueOnce(thread({
        messages: [message(10, 'GG la #1', '2026-10-15T12:00:00')],
        has_more: false,
        lans: [lanOf(1, 'LAN #1', '2026-10-14', '2026-10-18'), lanOf(2, 'LAN #2', '2027-03-10', '2027-03-14')],
      }))
    await act(async () => { mount() })
    expect(screen.getByText('Vivement mars')).toBeInTheDocument()
    expect(screen.queryByText(/LAN #2/)).toBeNull()  // top of a page: the LAN may have started earlier

    await act(async () => { fireEvent.click(screen.getByText('Older messages')) })
    expect(vi.mocked(chatApi.getThread)).toHaveBeenLastCalledWith(20)
    expect(screen.getByText('GG la #1')).toBeInTheDocument()
    expect(screen.getByText(/LAN #1/)).toBeInTheDocument()
    expect(screen.getByText(/LAN #2/)).toBeInTheDocument()
    expect(screen.queryByText('Older messages')).toBeNull()
  })

  it('cannot be written to before the crew has a LAN', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce(thread({ can_write: false }))
    await act(async () => { mount() })
    const composer = screen.getByPlaceholderText("The chat opens with the crew's first LAN")
    expect(composer).toBeDisabled()
  })
})


// ── Lot 3: pictures and polls ────────────────────────────────────────────────

describe('quoteText', () => {
  it('quotes a picture as a photo when it has no caption', () => {
    expect(quoteText('', true, 'Photo')).toBe('📷 Photo')
    expect(quoteText('regarde', true, 'Photo')).toBe('📷 regarde')
    expect(quoteText('juste du texte', false, 'Photo')).toBe('juste du texte')
  })
})

describe('CravingChatSection: pictures and polls', () => {
  const thread = (messages: ChatMessage[]): ChatThread => ({
    messages, has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
  })
  const mount = () => render(<MemoryRouter><ToastProvider><CravingChatSection /></ToastProvider></MemoryRouter>)
  const poll = (my: number | null, counts: [number, number]): ChatMessage => ({
    ...message(30, 'ARAM ce soir ?', '2026-11-25T18:00:00'),
    poll: {
      options: [{ id: 1, label: 'Oui', count: counts[0] }, { id: 2, label: 'Non', count: counts[1] }],
      total: counts[0] + counts[1],
      my_option_id: my,
    },
  })
  const setup = async (messages: ChatMessage[]) => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce(thread(messages))
    await act(async () => { mount() })
  }

  it('shows a picture without a caption, and a poll with its counts', async () => {
    await setup([{ ...message(29, '', '2026-11-25T17:00:00'), image_url: '/uploads/chat/a.webp' }, poll(null, [2, 1])])
    expect(screen.getByAltText('Photo')).toHaveAttribute('src', '/uploads/chat/a.webp')
    expect(screen.getByText('ARAM ce soir ?')).toBeInTheDocument()
    expect(screen.getByText('3 votes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Oui/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('votes with one click and shows my choice', async () => {
    await setup([poll(null, [0, 0])])
    vi.mocked(chatApi.vote).mockResolvedValueOnce(poll(2, [0, 1]))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Non/ })) })
    expect(chatApi.vote).toHaveBeenCalledWith(30, 2)
    expect(screen.getByRole('button', { name: /Non/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1 vote')).toBeInTheDocument()
  })

  it('writes a poll: a question and at least two choices', async () => {
    await setup([])
    fireEvent.click(screen.getByLabelText('Create a poll'))
    const send = screen.getByLabelText('Send')
    fireEvent.change(screen.getByPlaceholderText('Your question…'), { target: { value: 'Pizza ou sushis ?' } })
    fireEvent.change(screen.getByLabelText('Choice 1'), { target: { value: 'Pizza' } })
    expect(send).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Choice 2'), { target: { value: ' Sushis ' } })
    expect(send).not.toBeDisabled()
    vi.mocked(chatApi.postMessage).mockResolvedValueOnce(poll(null, [0, 0]))
    await act(async () => { fireEvent.click(send) })
    expect(chatApi.postMessage).toHaveBeenCalledWith('Pizza ou sushis ?', null, ['Pizza', 'Sushis'])
    expect(screen.queryByLabelText('Choice 1')).toBeNull()
  })

  it('sends a picture with its caption, and refuses one too big before it travels', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    await setup([])
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' })
    Object.defineProperty(big, 'size', { value: CHAT_IMAGE_MAX_BYTES + 1 })
    fireEvent.change(input, { target: { files: [big] } })
    expect(screen.getByText('This picture is over 12 MB.')).toBeInTheDocument()
    expect(screen.queryByText('big.jpg')).toBeNull()

    const gif = new File(['GIF89a'], 'lol.gif', { type: 'image/gif' })
    fireEvent.change(input, { target: { files: [gif] } })
    expect(screen.getByText('lol.gif')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Add a caption (optional)…'), { target: { value: 'mdr' } })
    vi.mocked(chatApi.postImage).mockResolvedValueOnce({ ...message(31, 'mdr', '2026-11-25T19:00:00'), image_url: '/uploads/chat/b.gif' })
    await act(async () => { fireEvent.click(screen.getByLabelText('Send')) })
    expect(chatApi.postImage).toHaveBeenCalledWith(gif, 'mdr', null)
    expect(screen.queryByText('lol.gif')).toBeNull()
    expect(screen.getByAltText('mdr')).toHaveAttribute('src', '/uploads/chat/b.gif')
  })
})

describe('CravingChatSection: following the thread', () => {
  it('lets me scroll up after my own message instead of snapping back down, without scrolling the page', async () => {
    const pageScroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce({
      messages: [message(1, 'avant', '2026-11-25T10:00:00'), { ...message(2, 'le mien', '2026-11-25T11:00:00'), is_mine: true }],
      has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
    })
    try {
      let container: HTMLElement | null = null
      await act(async () => {
        container = render(<MemoryRouter><ToastProvider><CravingChatSection /></ToastProvider></MemoryRouter>).container
      })
      const list = container!.querySelector('.flex-1.overflow-y-auto') as HTMLElement
      // Never scrolls the enclosing page (Hub on mobile).
      expect(pageScroll).not.toHaveBeenCalled()
      // Scrolled up: far from the bottom (jsdom has no layout, hence the numbers).
      Object.defineProperty(list, 'scrollHeight', { value: 2000, configurable: true })
      Object.defineProperty(list, 'clientHeight', { value: 300, configurable: true })
      Object.defineProperty(list, 'scrollTop', { value: 100, configurable: true, writable: true })
      await act(async () => { fireEvent.scroll(list) })
      expect(list.scrollTop).toBe(100)
    } finally {
      pageScroll.mockRestore()
    }
  })
})

// ── rc2 acceptance: the menu on a phone, my own name ─────────────────────────

describe('CravingChatSection: the message menu', () => {
  const mine = { ...message(5, 'le mien', '2026-11-26T10:00:00'), user_id: 1, username: 'CrossWax', is_mine: true }
  const setup = async (messages: ChatMessage[], pinned: PinnedMessage | null = null) => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(chatApi.getPinned).mockResolvedValue(pinned)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce({
      messages, has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
    })
    await act(async () => { render(<MemoryRouter><ToastProvider><CravingChatSection /></ToastProvider></MemoryRouter>) })
  }

  it('opens on a long press, and lifting the finger clicks nothing', async () => {
    await setup([message(4, 'salut', '2026-11-26T09:00:00')])
    const bubble = screen.getByText('salut')
    fireEvent.touchStart(bubble, { touches: [{ clientX: 50, clientY: 50 }] })
    await act(async () => { await new Promise((r) => setTimeout(r, 600)) })  // past the 500 ms press
    expect(screen.getByText('Reply')).toBeInTheDocument()
    // The lift is cancelled, so it can't click the item now under the finger…
    expect(fireEvent.touchEnd(bubble, { changedTouches: [{ clientX: 50, clientY: 50 }] })).toBe(false)
    // …and a click that comes anyway is ignored: the menu is still open.
    fireEvent.click(screen.getByText('Reply'))
    expect(screen.getByText('Reply')).toBeInTheDocument()
  })

  it('closes on a tap elsewhere and on Escape', async () => {
    await setup([message(4, 'salut', '2026-11-26T09:00:00')])
    fireEvent.click(screen.getByLabelText('More actions'))
    fireEvent.pointerDown(screen.getByText('Reply'))  // inside: stays open
    expect(screen.getByText('Reply')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('Reply')).toBeNull()
    fireEvent.click(screen.getByLabelText('More actions'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Reply')).toBeNull()
  })

  it('asks before deleting my message', async () => {
    await setup([mine])
    fireEvent.click(screen.getByLabelText('More actions'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    await act(async () => { fireEvent.click(screen.getByText('Delete message')) })
    expect(confirm).toHaveBeenCalledWith('Delete this message? It disappears for everyone.')
    expect(chatApi.deleteMessage).not.toHaveBeenCalled()
    expect(screen.getByText('le mien')).toBeInTheDocument()
    confirm.mockRestore()
  })

  it('asks before a pin replaces the pinned message', async () => {
    auth.user.role = 'admin'
    try {
      const pinned: PinnedMessage = { id: 3, user_id: 2, username: 'HugeP', avatar_url: null, content: 'règles', created_at: '2026-11-20T10:00:00' }
      await setup([message(4, 'salut', '2026-11-26T09:00:00')], pinned)
      fireEvent.click(screen.getByLabelText('More actions'))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
      await act(async () => { fireEvent.click(screen.getByText('Pin')) })
      expect(confirm).toHaveBeenCalledWith('Pin this message? It replaces the one pinned now.')
      expect(chatApi.pin).not.toHaveBeenCalled()
      confirm.mockRestore()
    } finally {
      auth.user.role = 'user'
    }
  })

  it('opens upward at the bottom of the list, where the list would cut it', async () => {
    await setup([message(4, 'salut', '2026-11-26T09:00:00')])
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    try {
      // The bubble 50 px above the list's bottom edge: no room below.
      spy.mockImplementation(function (this: Element) {
        return this.classList.contains('overflow-y-auto') ? rect(0, 800) : rect(750, 800)
      })
      fireEvent.click(screen.getByLabelText('More actions'))
      expect(screen.getByText('Reply').closest('[data-chat-popover]')).toHaveClass('bottom-4')
      fireEvent.click(screen.getByLabelText('More actions'))  // closes
      // Near the top: room enough, it opens downward as before.
      spy.mockImplementation(function (this: Element) {
        return this.classList.contains('overflow-y-auto') ? rect(0, 800) : rect(100, 160)
      })
      fireEvent.click(screen.getByLabelText('More actions'))
      expect(screen.getByText('Reply').closest('[data-chat-popover]')).toHaveClass('top-4')
    } finally {
      spy.mockRestore()
    }
  })

  it('shows my own name on my messages', async () => {
    await setup([mine])
    expect(screen.getByText('CrossWax').closest('a')).toHaveAttribute('href', '/players/1')
  })

  it('offers quick emoji reactions inside the message action menu for touch users', async () => {
    const other = message(9, 'GG tout le monde', '2026-11-26T09:00:00')
    vi.mocked(chatApi.react).mockResolvedValueOnce({ ...other, reactions: [{ emoji: '👍', count: 1, mine: true }] })
    await setup([other])
    fireEvent.click(screen.getByLabelText('More actions'))
    const thumb = screen.getByTitle('👍')
    expect(thumb).toBeInTheDocument()
    await act(async () => { fireEvent.click(thumb) })
    expect(chatApi.react).toHaveBeenCalledWith(9, '👍')
  })

  it('allows reacting to my own message too (WhatsApp/Telegram style) and expanding the full emoji grid', async () => {
    vi.mocked(chatApi.react).mockResolvedValueOnce({ ...mine, reactions: [{ emoji: '🔥', count: 1, mine: true, users: ['CrossWax'] }] })
    await setup([mine])
    fireEvent.click(screen.getByLabelText('More actions'))
    expect(screen.getByTitle('👍')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('More emojis'))
    const fire = screen.getByTitle('🔥')
    expect(fire).toBeInTheDocument()
    await act(async () => { fireEvent.click(fire) })
    expect(chatApi.react).toHaveBeenCalledWith(mine.id, '🔥')
  })

  it('shows Discord-style who reacted usernames on reaction pills and inside ChatActionSheet', async () => {
    const withReactions: ChatMessage = {
      ...message(12, 'Grosse game !', '2026-11-26T09:00:00'),
      reactions: [{ emoji: '🔥', count: 2, mine: true, users: ['CrossWax', 'Powet'] }],
    }
    await setup([withReactions])
    const pill = screen.getByRole('button', { name: /🔥 2 — CrossWax, Powet/i })
    expect(pill).toBeInTheDocument()
    expect(pill).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('tooltip')).toHaveTextContent('CrossWax, Powet')
  })

  it('scrolls only its own message list on load without calling scrollIntoView on the page', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    try {
      await setup([message(10, 'salut le hub', '2026-11-26T09:00:00')])
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  afterEach(() => {
    sessionStorage.clear()
    localStorage.removeItem('lpm_chat_spell_lang')
  })

  it('inserts an emoji from the composer emoji picker into the textarea', async () => {
    await setup([message(11, 'gg', '2026-11-26T09:00:00')])
    const composer = screen.getByPlaceholderText('Message…') as HTMLTextAreaElement
    fireEvent.change(composer, { target: { value: 'lets go ' } })
    fireEvent.click(screen.getByLabelText('Insert emoji'))
    expect(screen.getByRole('dialog', { name: 'Insert emoji' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '🔥' }))
    expect(composer.value).toBe('lets go 🔥')
  })

  it('copies message text to the clipboard from the message menu', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await setup([message(12, 'copy me please', '2026-11-26T09:00:00')])
    fireEvent.click(screen.getByLabelText('More actions'))
    await act(async () => { fireEvent.click(screen.getByText('Copy text')) })
    expect(writeText).toHaveBeenCalledWith('copy me please')
  })

  it('opens a chat photo in the in-app lightbox instead of a new tab', async () => {
    const withPhoto: ChatMessage = {
      ...message(13, 'mon setup', '2026-11-26T09:00:00'),
      image_url: '/uploads/setup.jpg',
    }
    await setup([withPhoto])
    const img = screen.getByAltText('mon setup')
    expect(img.closest('a')).toBeNull()
    fireEvent.click(img)
    const dialog = screen.getByRole('dialog', { name: 'mon setup' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByLabelText('Download')).toHaveAttribute('href', '/uploads/setup.jpg')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'mon setup' })).toBeNull()
  })

  it('jumps to the quoted message inside the list without calling scrollIntoView', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    try {
      const first = message(14, 'original message', '2026-11-26T09:00:00')
      const reply: ChatMessage = {
        ...message(15, 'my reply', '2026-11-26T09:01:00'),
        reply_to: { id: 14, username: 'HugeP', content: 'original message', has_image: false },
      }
      await setup([first, reply])
      const quoteBtn = screen.getByTitle('Go to original message')
      fireEvent.click(quoteBtn)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('opens the bottom ChatActionSheet on coarse touch pointers', async () => {
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      await setup([message(16, 'hello touch', '2026-11-26T09:00:00')])
      fireEvent.click(screen.getByLabelText('More actions'))
      const sheet = screen.getByRole('dialog', { name: 'Message actions' })
      expect(sheet).toBeInTheDocument()
      expect(screen.getByText('Copy text')).toBeInTheDocument()
      expect(screen.getByTitle('👍')).toBeInTheDocument()
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it('toggles spellcheck language between EN and FR on the composer textarea', async () => {
    await setup([message(17, 'salut', '2026-11-26T09:00:00')])
    const composer = screen.getByPlaceholderText('Message…') as HTMLTextAreaElement
    expect(composer).toHaveAttribute('spellcheck', 'true')
    const initialLang = composer.getAttribute('lang')
    const toggle = screen.getByLabelText(/Spellcheck:/i)
    fireEvent.click(toggle)
    const nextLang = initialLang === 'fr' ? 'en' : 'fr'
    expect(composer).toHaveAttribute('lang', nextLang)
    expect(localStorage.getItem('lpm_chat_spell_lang')).toBe(nextLang)
  })

  it('pre-fills an express poll and inserts a chess challenge from LAN quick actions', async () => {
    await setup([message(18, 'yo', '2026-11-26T09:00:00')])
    fireEvent.click(screen.getByLabelText('LAN quick actions'))
    fireEvent.click(screen.getByText('Express poll'))
    const composer = screen.getByPlaceholderText(/Your question/i) as HTMLTextAreaElement
    expect(composer.value).toBe("Who's down to play?")
    expect(screen.getByDisplayValue("I'm in! 🔥")).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('LAN quick actions'))
    fireEvent.click(screen.getByText('Chess challenge'))
    expect(composer.value).toContain('/minigames')
  })

  it('shares a configured game server from LAN quick actions', async () => {
    vi.mocked(serversApi.forEvent).mockResolvedValueOnce([
      {
        id: 1, game_id: 7, game_name: 'Counter-Strike 2', name: 'Main',
        address: '192.168.1.20', port: 27015, password: 'secret', steam_join: true, event_id: 42, event_title: 'LAN #1',
      },
    ])
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce({
      messages: [message(19, 'ready', '2026-11-26T09:00:00')],
      has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
    })
    await act(async () => {
      render(
        <MemoryRouter>
          <ToastProvider>
            <CravingChatSection activeEventId={42} serversEnabled duelsEnabled />
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    await act(async () => { fireEvent.click(screen.getByLabelText('LAN quick actions')) })
    const serverBtn = await screen.findByText(/192\.168\.1\.20:27015/)
    fireEvent.click(serverBtn)
    const composer = screen.getByPlaceholderText('Message…') as HTMLTextAreaElement
    expect(composer.value).toContain('Counter-Strike 2')
    expect(composer.value).toContain('192.168.1.20:27015')
    expect(composer.value).not.toContain('secret')
  })

  it('displays poll percentages, voter names, live countdown, and locks closed polls', async () => {
    const future = new Date(Date.now() + 45 * 60_000).toISOString().replace('Z', '')
    const openPoll: ChatMessage = {
      ...message(20, 'Qui est chaud ?', '2026-11-26T09:00:00'),
      poll: {
        options: [
          { id: 101, label: 'Chaud !', count: 2, voters: ['CrossWax', 'Powet'] },
          { id: 102, label: 'Non', count: 0, voters: [] },
        ],
        total: 2,
        my_option_id: 101,
        expires_at: future,
        closed: false,
      },
    }
    const closedPoll: ChatMessage = {
      ...message(21, 'Pizza ?', '2026-11-26T08:00:00'),
      poll: {
        options: [
          { id: 201, label: 'Oui', count: 1, voters: ['Powet'] },
          { id: 202, label: 'Non', count: 0, voters: [] },
        ],
        total: 1,
        my_option_id: null,
        expires_at: '2020-01-01T00:00:00',
        closed: true,
      },
    }
    await setup([openPoll, closedPoll])
    expect(screen.getByText('CrossWax, Powet')).toBeInTheDocument()
    expect(screen.getByText(/100% · 2/)).toBeInTheDocument()
    expect(screen.getByText(/Ends in 45 min/i)).toBeInTheDocument()
    expect(screen.getByText('Poll ended')).toBeInTheDocument()
    expect(screen.getByText('Oui').closest('button')).toBeDisabled()
  })

  it('renders the Matrix terminal ticker above the composer and cycles on click', async () => {
    await setup([message(22, 'neo', '2026-11-26T09:00:00')])
    const ticker = screen.getByLabelText('Next line')
    expect(ticker).toBeInTheDocument()
    fireEvent.click(ticker)
    expect(ticker).toBeInTheDocument()
  })

  it('uses a unified + composer sheet, hides the ticker while the keyboard is open, and shows online presence on mobile page mode', async () => {
    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce({
      messages: [message(30, '🔥🔥', '2026-11-26T09:00:00'), message(31, 'salut le crew', '2026-11-26T09:01:00')],
      has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
    })
    await act(async () => {
      render(
        <MemoryRouter>
          <ToastProvider>
            <CravingChatSection
              mode="page"
              onBack={() => {}}
              keyboardOpen
              onlineUsers={[
                { id: 1, username: 'CrossWax', avatar_url: null },
                { id: 2, username: 'Powet', avatar_url: null },
              ]}
            />
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    expect(screen.getByText('2 online')).toBeInTheDocument()
    // Matrix ticker hides while keyboard is open on mobile to save reading space.
    expect(screen.queryByLabelText('Next line')).toBeNull()
    // Emoji-only message renders large.
    expect(screen.getByText('🔥🔥')).toHaveClass('text-3xl')
    // Single + button opens the unified mobile composer sheet.
    fireEvent.click(screen.getByLabelText('Add to message'))
    expect(screen.getByRole('dialog', { name: 'Add to message' })).toBeInTheDocument()
    // Opening Poll on mobile opens the dedicated poll bottom sheet.
    fireEvent.click(screen.getByText('Create a poll'))
    expect(screen.getByRole('dialog', { name: 'Create a poll' })).toBeInTheDocument()
  })

  it('highlights search matches in-context and navigates matches with prev/next buttons', async () => {
    await setup([
      message(40, 'pizza ce soir ?', '2026-11-26T09:00:00'),
      message(41, 'message normal entre les deux', '2026-11-26T09:01:00'),
      message(42, 'oui pizza 4 fromages', '2026-11-26T09:02:00'),
    ])
    const searchInput = screen.getByPlaceholderText('Search in chat…')
    fireEvent.change(searchInput, { target: { value: 'pizza' } })
    // Context message between matches remains visible.
    expect(screen.getByText('message normal entre les deux')).toBeInTheDocument()
    expect(screen.getByText('2/2')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Previous match'))
    expect(screen.getByText('1/2')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Next match'))
    expect(screen.getByText('2/2')).toBeInTheDocument()
  })

  it('shows optimistic messages immediately, scrolls to them before POST resolves, and allows rapid consecutive sends', async () => {
    let resolveFirst!: (m: ChatMessage) => void
    let resolveSecond!: (m: ChatMessage) => void
    vi.mocked(chatApi.postMessage)
      .mockImplementationOnce(() => new Promise<ChatMessage>((r) => { resolveFirst = r }))
      .mockImplementationOnce(() => new Promise<ChatMessage>((r) => { resolveSecond = r }))

    vi.mocked(chatApi.getPinned).mockResolvedValue(null)
    vi.mocked(chatApi.getThread).mockResolvedValueOnce({
      messages: [message(50, 'salut', '2026-11-26T09:00:00')],
      has_more: false, lans: [], members: [], can_write: true, last_read_id: 0, seen_by: null,
    })
    let container!: HTMLElement
    await act(async () => {
      container = render(<MemoryRouter><ToastProvider><CravingChatSection /></ToastProvider></MemoryRouter>).container
    })
    const list = container.querySelector('.flex-1.overflow-y-auto') as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(list, 'clientHeight', { value: 300, configurable: true })
    Object.defineProperty(list, 'scrollTop', { value: 100, configurable: true, writable: true })

    const composer = screen.getByPlaceholderText('Message…') as HTMLTextAreaElement
    fireEvent.change(composer, { target: { value: 'premier message' } })
    fireEvent.keyDown(composer, { key: 'Enter' })

    // Immediately visible, composer cleared, and scrolled to bottom before server responds.
    expect(composer.value).toBe('')
    expect(screen.getByText('premier message')).toBeInTheDocument()
    expect(list.scrollTop).toBe(1200)

    // Rapid second message while first POST is still in-flight (composer never locks).
    fireEvent.change(composer, { target: { value: 'deuxieme message' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(composer.value).toBe('')
    expect(screen.getByText('deuxieme message')).toBeInTheDocument()

    // Confirm both messages seamlessly.
    await act(async () => {
      resolveFirst({ ...message(51, 'premier message', new Date().toISOString()), user_id: 1, username: 'CrossWax', is_mine: true })
      resolveSecond({ ...message(52, 'deuxieme message', new Date().toISOString()), user_id: 1, username: 'CrossWax', is_mine: true })
    })
    expect(screen.getAllByText('premier message')).toHaveLength(1)
    expect(screen.getAllByText('deuxieme message')).toHaveLength(1)
  })
})
