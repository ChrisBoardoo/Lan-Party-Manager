import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AddToCalendarModal, {
  buildGoogleCalendarUrl,
  buildOutlookCalendarUrl,
} from './AddToCalendarModal'
import { ToastProvider } from '../../contexts/ToastContext'

describe('AddToCalendarModal URL builders', () => {
  it('builds exclusive end dates for all-day LAN events', () => {
    const gUrl = buildGoogleCalendarUrl({
      title: 'LAN Mars 2027',
      timing: { allDay: true, startDate: '2027-03-12', endDate: '2027-03-14' },
      location: 'Lyon',
    })
    expect(gUrl).toContain('dates=20270312%2F20270315')
    expect(gUrl).toContain('location=Lyon')

    const oUrl = buildOutlookCalendarUrl({
      title: 'LAN Mars 2027',
      timing: { allDay: true, startDate: '2027-03-12', endDate: '2027-03-14' },
    })
    expect(oUrl).toContain('allday=true')
    expect(oUrl).toContain('startdt=2027-03-12')
    expect(oUrl).toContain('enddt=2027-03-15')
  })

  it('builds timed UTC ranges for WAN Warmups', () => {
    const gUrl = buildGoogleCalendarUrl({
      title: 'WAN Warmup — CS2',
      timing: { allDay: false, startIso: '2026-12-20T20:00:00Z', durationHours: 2 },
    })
    expect(gUrl).toContain('dates=20261220T200000Z%2F20261220T220000Z')
  })
})

describe('AddToCalendarModal UI', () => {
  it('renders providers and triggers .ics download with confirmation', async () => {
    const onDownload = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(
      <ToastProvider>
        <AddToCalendarModal
          title="LAN Test"
          timing={{ allDay: true, startDate: '2027-03-12', endDate: '2027-03-14' }}
          location="Salle des fêtes"
          onDownloadIcs={onDownload}
          onClose={onClose}
        />
      </ToastProvider>,
    )

    expect(screen.getByText('LAN Test')).toBeTruthy()
    expect(screen.getByText('Salle des fêtes')).toBeTruthy()
    const dlBtn = screen.getByRole('button', { name: /ics|calendar\.downloadIcs/i })
    fireEvent.click(dlBtn)
    await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1))
  })
})
