import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { FramedAvatar, StyledName } from './Framed'
import { NAME_COLORS } from '../../lib/nameColors'

// The frame and the name colour (backend cosmetics.py): a member who wears
// nothing gets their avatar and name untouched; a frame is a ring around the
// avatar's own box whose colours turn, on every size (2026-11-27); a name is
// one colour of the palette, never a gradient.
describe('FramedAvatar / StyledName', () => {
  it('leaves the avatar as it is without a frame', () => {
    const { container } = render(
      <FramedAvatar userId={7}>
        <div data-testid="box" />
      </FramedAvatar>,
    )
    expect(container.querySelector('.lpm-frame')).toBeNull()
    expect(container.querySelector('[data-testid="box"]')).not.toBeNull()
  })

  it('rings the avatar with the frame worn, its turning layer behind, at every size', () => {
    const { container, rerender } = render(
      <FramedAvatar frame="rainbow">
        <div data-testid="box" />
      </FramedAvatar>,
    )
    const ring = container.querySelector('.lpm-frame')
    expect(ring?.getAttribute('data-frame')).toBe('rainbow')
    expect(ring?.classList.contains('lpm-frame--lg')).toBe(false)
    // The turning layer comes first, so it sits under the avatar, and is hidden from readers.
    const foil = ring?.firstElementChild
    expect(foil?.classList.contains('lpm-frame__foil')).toBe(true)
    expect(foil?.getAttribute('aria-hidden')).toBe('true')
    expect(foil?.querySelector('span')).not.toBeNull()
    expect(ring?.lastElementChild?.getAttribute('data-testid')).toBe('box')
    rerender(
      <FramedAvatar frame="gold" large round>
        <div />
      </FramedAvatar>,
    )
    const large = container.querySelector('.lpm-frame')
    expect(large?.classList.contains('lpm-frame--lg')).toBe(true)
    expect(large?.classList.contains('rounded-full')).toBe(true)
    expect(large?.querySelector('.lpm-frame__foil')).not.toBeNull()
  })

  it('keeps an empty room without a turning layer', () => {
    const { container } = render(
      <FramedAvatar frame={null} keepSpace>
        <div />
      </FramedAvatar>,
    )
    expect(container.querySelector('.lpm-frame')?.getAttribute('data-frame')).toBe('none')
    expect(container.querySelector('.lpm-frame__foil')).toBeNull()
  })

  it('colours the name with the shade picked, or leaves it as it is', () => {
    const { container, rerender } = render(<StyledName userId={7}>alice</StyledName>)
    expect(container.querySelector('[data-color]')).toBeNull()
    expect(container.textContent).toBe('alice')
    rerender(<StyledName color="mint">alice</StyledName>)
    const name = container.querySelector<HTMLElement>('[data-color]')
    expect(name?.getAttribute('data-color')).toBe('mint')
    expect(name?.style.color).toBe('rgb(110, 231, 183)')
    expect(NAME_COLORS.mint).toBe('#6ee7b7')
    rerender(<StyledName color={null}>alice</StyledName>)
    expect(container.querySelector('[data-color]')).toBeNull()
  })
})
