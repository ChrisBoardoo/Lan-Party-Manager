import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import '../i18n'
import { ConfirmProvider, useConfirm } from './ConfirmContext'

function Harness() {
  const { confirm, showSecret } = useConfirm()
  const [result, setResult] = useState('idle')
  return (
    <div>
      <button type="button" onClick={async () => setResult(String(await confirm({ message: 'Delete item?', destructive: true })))}>
        Ask
      </button>
      <button
        type="button"
        onClick={async () => setResult(String(await confirm({ message: 'Really delete?', requireText: 'CrossWax', destructive: true })))}
      >
        AskTyped
      </button>
      <button
        type="button"
        onClick={async () => {
          await showSecret({ title: 'Reset', message: 'Temporary password:', secret: 'Tmp#42' })
          setResult('secret-closed')
        }}
      >
        ShowSecret
      </button>
      <span data-testid="result">{result}</span>
    </div>
  )
}

describe('ConfirmContext & Modal', () => {
  it('resolves true on confirm and false on Escape', async () => {
    render(<ConfirmProvider><Harness /></ConfirmProvider>)
    fireEvent.click(screen.getByText('Ask'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Delete item?')).toBeInTheDocument()

    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('result')).toHaveTextContent('false')

    fireEvent.click(screen.getByText('Ask'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm' })) })
    expect(screen.getByTestId('result')).toHaveTextContent('true')
  })

  it('requires exact typed confirmation when requireText is set', async () => {
    render(<ConfirmProvider><Harness /></ConfirmProvider>)
    fireEvent.click(screen.getByText('AskTyped'))
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' })
    expect(confirmBtn).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText('CrossWax'), { target: { value: 'CrossWax' } })
    expect(confirmBtn).not.toBeDisabled()
    await act(async () => { fireEvent.click(confirmBtn) })
    expect(screen.getByTestId('result')).toHaveTextContent('true')
  })

  it('renders copyable secret modal instead of window.prompt', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<ConfirmProvider><Harness /></ConfirmProvider>)
    fireEvent.click(screen.getByText('ShowSecret'))
    expect(screen.getByText('Tmp#42')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Copy/i })) })
    expect(writeText).toHaveBeenCalledWith('Tmp#42')
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]) })
    expect(screen.getByTestId('result')).toHaveTextContent('secret-closed')
  })
})
