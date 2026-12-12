import { describe, it, expect } from 'vitest'
import { formatPrice, parsePrice, priceInput, MAX_PRICE_CENTS } from './merch'

describe('merch prices', () => {
  it('shows a round price without cents, the others with two digits', () => {
    expect(formatPrice(2500, '€')).toBe('25€')
    expect(formatPrice(2499, '€')).toBe('24.99€')
    expect(formatPrice(2450, '$')).toBe('24.50$')
    expect(formatPrice(0, '£')).toBe('0£')
  })

  it('reads what an admin types, with a dot or a comma', () => {
    expect(parsePrice('25')).toBe(2500)
    expect(parsePrice(' 24.99 ')).toBe(2499)
    expect(parsePrice('24,9')).toBe(2490)
    expect(parsePrice('0')).toBe(0)
    expect(parsePrice('')).toBeNull()
    expect(parsePrice('   ')).toBeNull()
  })

  it('refuses what is not an amount, or more than the server takes', () => {
    for (const text of ['abc', '-5', '24.999', '1e3', '24 €', '1.2.3', '1000001']) {
      expect(parsePrice(text), text).toBeUndefined()
    }
    expect(parsePrice('100000')).toBe(MAX_PRICE_CENTS)
    expect(parsePrice('100000.01')).toBeUndefined()
  })

  it('gives the price box back what was stored', () => {
    expect(priceInput(null)).toBe('')
    expect(priceInput(2500)).toBe('25')
    expect(priceInput(2499)).toBe('24.99')
    expect(parsePrice(priceInput(2450))).toBe(2450)
  })
})
