import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { mockFetchOnce } from '../test/mockFetch'
import { ChatSidebar } from './ChatSidebar'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ChatSidebar />
    </MemoryRouter>,
  )
}

describe('ChatSidebar', () => {
  it('shows the chat header and input bar when signed in', async () => {
    mockFetchOnce(200, [{ type: 'name', value: 'alice' }])

    renderAt('/')

    expect(await screen.findByText('alice')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Type a message...')).toBeInTheDocument()
  })

  it("offers 'Log in to chat' rather than the chat UI when signed out", async () => {
    mockFetchOnce(401)

    renderAt('/')

    expect(await screen.findByRole('button', { name: 'Log in to chat' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Type a message...')).not.toBeInTheDocument()
  })

  // The bug this guards: the mount effect awaited getCurrentUser() with no
  // catch/finally, so a rejected fetch never reached setLoading(false) and the
  // sidebar spun 'Loading...' forever -- silently, since nothing caught the
  // rejection either.
  it('leaves the loading state and reports a failed session fetch instead of spinning forever', async () => {
    mockFetchOnce(500)

    renderAt('/')

    expect(await screen.findByText('Failed to load your session.')).toBeInTheDocument()
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
  })
})
