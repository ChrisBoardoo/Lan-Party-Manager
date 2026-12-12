/** Capture-phase auto-recovery for broken `/uploads/...` images (avatars,
 *  thumbnails, covers). If a browser or WebView2 HTTP cache entry is corrupted
 *  for an immutable upload URL, retry ONCE with a cache-busting query parameter
 *  before giving up and letting the component's fallback render. */
export function buildRetryUploadUrl(src: string): string | null {
  try {
    const parsed = new URL(src, window.location.origin)
    if (parsed.origin !== window.location.origin) return null
    if (!parsed.pathname.startsWith('/uploads/')) return null
    if (parsed.searchParams.has('_r')) return null
    parsed.searchParams.set('_r', '1')
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    return null
  }
}

export function installUploadImageRecovery(): () => void {
  const onError = (event: Event) => {
    const target = event.target
    if (!(target instanceof HTMLImageElement)) return
    if (target.dataset.lpmRetried === '1') return
    const nextUrl = buildRetryUploadUrl(target.currentSrc || target.getAttribute('src') || '')
    if (!nextUrl) return
    target.dataset.lpmRetried = '1'
    target.src = nextUrl
  }
  window.addEventListener('error', onError, true)
  return () => window.removeEventListener('error', onError, true)
}
