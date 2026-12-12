// Reads and clears a pending PWA Web Share Target payload deposited by
// public/sw.js when the user shares a photo, link, or text from Android into
// LPM's Craving Chat.

export const SHARE_CACHE_NAME = 'lpm-share-target-v1'
export const SHARE_META_KEY = '/__lpm_share_meta__'
export const SHARE_FILE_KEY = '/__lpm_share_file__'

export interface PendingShare {
  file?: File
  text?: string
}

interface ShareMeta {
  title?: string
  text?: string
  url?: string
  filename?: string
  type?: string
}

/** Combine non-empty shared text parts (title, text, url) without duplicates. */
export function buildSharedText(meta: ShareMeta): string {
  const parts: string[] = []
  for (const raw of [meta.title, meta.text, meta.url]) {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (!trimmed) continue
    if (parts.some((p) => p.includes(trimmed))) continue
    parts.push(trimmed)
  }
  return parts.join(' ').trim()
}

/** Consume and immediately purge any pending PWA share payload. */
export async function consumePendingShare(): Promise<PendingShare | null> {
  if (typeof caches === 'undefined') return null
  try {
    const cache = await caches.open(SHARE_CACHE_NAME)
    const [metaRes, fileRes] = await Promise.all([
      cache.match(SHARE_META_KEY),
      cache.match(SHARE_FILE_KEY),
    ])
    if (!metaRes && !fileRes) return null

    const meta: ShareMeta = metaRes ? await metaRes.json().catch(() => ({})) : {}
    let file: File | undefined
    if (fileRes) {
      const blob = await fileRes.blob()
      if (blob.size > 0) {
        const name = meta.filename || 'shared-photo.jpg'
        const type = meta.type || blob.type || 'image/jpeg'
        file = new File([blob], name, { type })
      }
    }

    await caches.delete(SHARE_CACHE_NAME)

    const text = buildSharedText(meta)
    if (!file && !text) return null
    return { ...(file ? { file } : {}), ...(text ? { text } : {}) }
  } catch {
    return null
  }
}
