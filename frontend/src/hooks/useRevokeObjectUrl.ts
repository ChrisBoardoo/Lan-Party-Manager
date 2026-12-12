import { useEffect } from 'react'

/**
 * Revokes `url` once it's replaced and on unmount, when it's an object URL
 * (`blob:`): the preview of a picked file keeps the whole file in memory until
 * then, a phone photo being several MB. Any other URL is left alone, so a
 * preview state that starts as the stored image's address can use it as is.
 */
export function useRevokeObjectUrl(url: string | null | undefined) {
  useEffect(() => {
    if (!url || !url.startsWith('blob:')) return
    return () => URL.revokeObjectURL(url)
  }, [url])
}
