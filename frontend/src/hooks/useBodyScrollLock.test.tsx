import { useEffect, useState } from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { act, render, renderHook } from '@testing-library/react'
import { lockBodyScroll, useBodyScrollLock } from './useBodyScrollLock'

beforeEach(() => {
  document.body.style.overflow = ''
})

describe('lockBodyScroll', () => {
  it('gives the page its scroll back only when the last layer goes, in any order', () => {
    document.body.style.overflow = 'auto'
    const first = lockBodyScroll()
    const second = lockBodyScroll()
    expect(document.body.style.overflow).toBe('hidden')
    first()
    expect(document.body.style.overflow).toBe('hidden')
    first() // a second call of the same release counts for nothing
    expect(document.body.style.overflow).toBe('hidden')
    second()
    expect(document.body.style.overflow).toBe('auto')
  })
})

describe('useBodyScrollLock', () => {
  it('locks while active', () => {
    const { rerender, unmount } = renderHook(({ active }) => useBodyScrollLock(active), { initialProps: { active: false } })
    expect(document.body.style.overflow).toBe('')
    rerender({ active: true })
    expect(document.body.style.overflow).toBe('hidden')
    rerender({ active: false })
    expect(document.body.style.overflow).toBe('')
    rerender({ active: true })
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  // The 2026-11-14 bug: the Souvenirs workshop (parent) re-ran its effect when
  // its studio (child) opened; the child's effect ran first, so the parent
  // saved "hidden" as the page's value and restored it on close.
  it('survives a parent whose effects re-run while a nested layer opens and closes', () => {
    function Child() {
      useBodyScrollLock()
      return null
    }
    let setChild: (open: boolean) => void = () => {}
    function Parent() {
      const [child, set] = useState(false)
      setChild = set
      useBodyScrollLock()
      // Something else in the parent depends on the child, like the
      // workshop's Escape handler.
      useEffect(() => {}, [child])
      return child ? <Child /> : null
    }
    const { unmount } = render(<Parent />)
    expect(document.body.style.overflow).toBe('hidden')
    act(() => setChild(true))
    act(() => setChild(false))
    act(() => setChild(true))
    expect(document.body.style.overflow).toBe('hidden')
    unmount()
    expect(document.body.style.overflow).toBe('')
  })
})
