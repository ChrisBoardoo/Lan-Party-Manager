import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FlashLanModal from './FlashLanModal'

const mockUpload = vi.fn()
const mockPush = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}))

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ push: (...args: unknown[]) => mockPush(...args) }),
}))

vi.mock('../../lib/api', () => ({
  mediaApi: {
    upload: (...args: unknown[]) => mockUpload(...args),
  },
}))

describe('FlashLanModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock-preview'),
      revokeObjectURL: vi.fn(),
    })
    mockUpload.mockResolvedValue({
      id: 99,
      url: '/uploads/media/shot.png',
    })
  })

  it('uploads selected image with flashKiosk=true and caption', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onUploaded = vi.fn()
    const { container } = render(
      <FlashLanModal eventId={4} onClose={onClose} onUploaded={onUploaded} />,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([new Uint8Array([1, 2, 3])], 'lan.png', { type: 'image/png' })
    await user.upload(fileInput, file)

    await user.type(screen.getByLabelText('flashLan.captionLabel'), 'Pizza time!')
    await user.click(screen.getByRole('button', { name: 'flashLan.sendToKiosk' }))

    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1))
    expect(mockUpload.mock.calls[0][0]).toBe(file)
    expect(mockUpload.mock.calls[0][1]).toBe('Pizza time!')
    expect(mockUpload.mock.calls[0][2]).toBe(4)
    expect(mockUpload.mock.calls[0][4]).toBe(true)
    expect(onUploaded).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})
