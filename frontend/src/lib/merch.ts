// The merch showcase's prices (backend router_merch.py): integer cents of the
// instance currency, shown as "from" — the real price is the shop's.

/** The server's ceiling (MAX_PRICE_CENTS): 100 000 in the currency. */
export const MAX_PRICE_CENTS = 100_000_00

/** "25€" for a round price, "24.99€" otherwise — the treasury's notation. */
export function formatPrice(cents: number, currency: string): string {
  const amount = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
  return `${amount}${currency}`
}

/** What an admin typed in the price box: null when empty, cents when it's an
 *  amount ("25", "24.99" or "24,99"), undefined when it's neither. */
export function parsePrice(text: string): number | null | undefined {
  const value = text.trim().replace(',', '.')
  if (!value) return null
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return undefined
  const [whole, fraction = ''] = value.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return cents <= MAX_PRICE_CENTS ? cents : undefined
}

/** The price box's text for a stored price (the reverse of parsePrice). */
export function priceInput(cents: number | null): string {
  return cents === null ? '' : formatPrice(cents, '')
}
