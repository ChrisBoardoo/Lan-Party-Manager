import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import i18n from '../../i18n'
import { ToastProvider } from '../../contexts/ToastContext'
import { merchApi } from '../../lib/api'
import type { MerchItem } from '../../types'
import MerchItemCard from './MerchItemCard'

// One item of the merch showcase: the front turns over to the back when there
// is one, the shop link opens as typed, and "I have one" goes both ways.

vi.mock('../../lib/api', () => ({ merchApi: { own: vi.fn(), disown: vi.fn() } }))
vi.mock('../../lib/desktopBridge', () => ({ isEmbeddedInDesktop: () => false, requestOpenExternal: vi.fn() }))

const own = vi.mocked(merchApi.own)
const disown = vi.mocked(merchApi.disown)

function item(over: Partial<MerchItem> = {}): MerchItem {
  return {
    id: 3,
    name: 'LAN 2026 T-shirt',
    description: 'Black, logo on the back',
    price_cents: 2500,
    link_url: 'https://shop.example.com/t-shirt-lan-2026',
    link_host: 'shop.example.com',
    sort_order: 0,
    featured: false,
    photos: [
      { id: 1, url: '/uploads/merch/front.webp' },
      { id: 2, url: '/uploads/merch/back.webp' },
    ],
    owners: [],
    owned: false,
    owned_size: null,
    owned_color: null,
    ...over,
  }
}

function show(it: MerchItem, onChange = vi.fn(), onZoom = vi.fn()) {
  render(
    <ToastProvider>
      <MerchItemCard item={it} currency="€" onChange={onChange} onZoom={onZoom} />
    </ToastProvider>,
  )
  return { onChange, onZoom }
}

describe('MerchItemCard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    own.mockReset()
    disown.mockReset()
  })

  it('shows the item, its price and the link to the shop', () => {
    show(item())
    expect(screen.getByRole('heading', { name: 'LAN 2026 T-shirt' })).toBeInTheDocument()
    expect(screen.getByText('from 25€')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /Order on shop\.example\.com/ })
    expect(link).toHaveAttribute('href', 'https://shop.example.com/t-shirt-lan-2026')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('turns over to the back and back again', () => {
    const { onZoom } = show(item())
    const flip = screen.getByRole('button', { name: 'Show the back' })
    expect(flip).toHaveAttribute('data-flipped', 'false')
    fireEvent.click(flip)
    expect(flip).toHaveAttribute('data-flipped', 'true')
    expect(flip).toHaveAccessibleName('Show the front')
    // The full-size view opens on the side being shown.
    fireEvent.click(screen.getByRole('button', { name: 'See the photos full size' }))
    expect(onZoom).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }), 1)
  })

  it('has nothing to turn over with one photo, and no price when none is set', () => {
    show(item({ photos: [{ id: 1, url: '/uploads/merch/front.webp' }], price_cents: null }))
    expect(screen.queryByRole('button', { name: 'Show the back' })).toBeNull()
    expect(screen.queryByText(/^from /)).toBeNull()
  })

  it('says who has one', () => {
    show(item({ owners: [{ id: 1, username: 'alice', avatar_url: null }, { id: 2, username: 'bob', avatar_url: '/a.webp' }] }))
    expect(screen.getByText('2 crew members have one')).toBeInTheDocument()
  })

  it('"I have one" declares it, and a second click takes it back', async () => {
    const declared = item({ owned: true, owners: [{ id: 9, username: 'me', avatar_url: null }] })
    own.mockResolvedValue(declared)
    const { onChange } = show(item())
    const button = screen.getByRole('button', { name: 'I have one' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(button)
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(declared))
    expect(own).toHaveBeenCalledWith(3)

    disown.mockResolvedValue(item())
    const second = show(declared)
    const pressed = screen.getAllByRole('button', { name: 'I have one' })[1]
    expect(pressed).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(pressed)
    await waitFor(() => expect(second.onChange).toHaveBeenCalled())
    expect(disown).toHaveBeenCalledWith(3)
  })
})
