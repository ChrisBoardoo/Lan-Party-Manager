/**
 * Mobile-friendly helpers for Craving Chat:
 * - Client-side image resize/compression before upload (so 48MP iPhone photos
 *   upload in <1s on 4G without changing GIF animations or tiny assets).
 * - Emoji-only detection (1 to 3 emojis without text -> rendered large like
 *   WhatsApp / Discord / Telegram).
 */

const MAX_DIMENSION_PX = 1920
export const CHAT_IMAGE_COMPRESS_THRESHOLD_BYTES = 450 * 1024
const COMPRESS_QUALITY = 0.85

interface IntlSegmenterLike {
  segment(input: string): Iterable<{ segment: string }>
}

interface IntlWithSegmenter {
  Segmenter?: new (locales?: string | string[], options?: { granularity?: 'grapheme' | 'word' | 'sentence' }) => IntlSegmenterLike
}

// Matches a single emoji grapheme (including skin-tone modifiers, ZWJ sequences
// and variation selectors) without matching ASCII digits, *, # or letters.
const EMOJI_TOKEN_RE = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2})$/u

/**
 * Returns true when `text` contains strictly 1 to 3 emoji glyphs (whitespace
 * ignored) and no letters/digits/punctuation.
 */
export function isEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 48) return false

  // Fast reject if any ASCII alphanumeric or common punctuation is present.
  if (/[a-zA-Z0-9.,!?;:/\\@()[\]{}<>'"`~_+=-]/.test(trimmed)) return false

  const compact = trimmed.replace(/\s+/g, '')
  if (!compact) return false

  let segments: string[]
  const SegmenterCtor = typeof Intl !== 'undefined' ? (Intl as unknown as IntlWithSegmenter).Segmenter : undefined
  if (typeof SegmenterCtor === 'function') {
    const seg = new SegmenterCtor(undefined, { granularity: 'grapheme' })
    segments = Array.from(seg.segment(compact), (s) => s.segment)
  } else {
    // Fallback splitting on ZWJ-aware pictographic clusters.
    const matches = compact.match(/(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|.)/gu)
    segments = matches ?? []
  }

  if (segments.length < 1 || segments.length > 3) return false
  return segments.every((token) => EMOJI_TOKEN_RE.test(token))
}

function replaceExtension(filename: string, ext: string): string {
  const base = filename.replace(/\.[^.]+$/, '') || 'photo'
  return `${base}.${ext}`
}

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Resize & compress large non-GIF chat photos on the client before uploading.
 * Always falls back to the original file if compression fails or doesn't save bytes.
 */
export async function compressChatImage(file: File): Promise<File> {
  if (typeof document === 'undefined') return file
  if (file.type === 'image/gif') return file
  if (!file.type.startsWith('image/')) return file
  if (file.size <= CHAT_IMAGE_COMPRESS_THRESHOLD_BYTES) return file

  try {
    const img = await loadHtmlImage(file)
    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    if (!srcW || !srcH) return file

    const longest = Math.max(srcW, srcH)
    const scale = longest > MAX_DIMENSION_PX ? MAX_DIMENSION_PX / longest : 1
    const dstW = Math.max(1, Math.round(srcW * scale))
    const dstH = Math.max(1, Math.round(srcH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = dstW
    canvas.height = dstH
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(img, 0, 0, dstW, dstH)

    // Prefer WebP when supported by the browser canvas; fallback to JPEG.
    let blob = await canvasToBlob(canvas, 'image/webp', COMPRESS_QUALITY)
    let outMime = 'image/webp'
    let outExt = 'webp'

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', COMPRESS_QUALITY)
      outMime = 'image/jpeg'
      outExt = 'jpg'
    }

    if (!blob || blob.size >= file.size) return file

    return new File([blob], replaceExtension(file.name, outExt), {
      type: outMime,
      lastModified: file.lastModified,
    })
  } catch {
    return file
  }
}
