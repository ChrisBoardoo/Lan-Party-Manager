import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import '../../i18n'
import TeamMembersModal from './TeamMembersModal'
import type { Team, User } from '../../types'

const SAMPLE_TEAM: Team = {
  id: 7,
  team_name: 'Où est Charlie Manager',
  score: 9,
  color: '#16a34a',
  seed: 1,
  members: [
    { id: 1, player_name: 'CrossWax', user_id: 10 },
    { id: 2, player_name: 'Byndou', user_id: 11 },
    { id: 3, player_name: 'Alfonso', user_id: null },
  ],
}

const USERS = new Map<number, Pick<User, 'id' | 'username' | 'avatar_url'>>([
  [10, { id: 10, username: 'CrossWax', avatar_url: null }],
  [11, { id: 11, username: 'Byndou', avatar_url: null }],
])

describe('TeamMembersModal', () => {
  it('renders crew members sorted alphabetically with profile links and guest badge', () => {
    render(
      <MemoryRouter>
        <TeamMembersModal
          team={SAMPLE_TEAM}
          subtitle="3W · 0D · 0L · 9 pts"
          usersById={USERS}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Où est Charlie Manager')).toBeInTheDocument()
    expect(screen.getByText(/3W · 0D · 0L · 9 pts/)).toBeInTheDocument()

    // Verify alphabetical order in the DOM: Alfonso -> Byndou -> CrossWax.
    const names = ['Alfonso', 'Byndou', 'CrossWax'].map((n) => screen.getByText(n))
    expect(names[0].compareDocumentPosition(names[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(names[1].compareDocumentPosition(names[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Linked members point to their player profiles; guest displays Guest badge.
    expect(screen.getByRole('link', { name: /Byndou/ })).toHaveAttribute('href', '/players/11')
    expect(screen.getByRole('link', { name: /CrossWax/ })).toHaveAttribute('href', '/players/10')
    expect(screen.getByText('Guest')).toBeInTheDocument()
  })

  it('closes on Escape and close button click', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <TeamMembersModal team={SAMPLE_TEAM} usersById={USERS} onClose={onClose} />
      </MemoryRouter>,
    )

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.click(screen.getByLabelText('Close'))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
