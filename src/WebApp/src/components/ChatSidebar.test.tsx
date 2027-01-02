import { StrictMode } from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { mockFetchOnce, mockFetchWithLatency } from '../test/mockFetch'
import { ChatSidebar } from './ChatSidebar'

// Wraps at the outermost level, the way main.tsx does it for the real app
// (StrictMode around the router). Placement is load-bearing here: StrictMode
// *inside* a MemoryRouter turned out not to double-invoke effects, so a test
// nesting it that way would assert against a mount pattern the app never has.
function renderAt(path: string, strict = false) {
  const tree = <MemoryRouter initialEntries={[path]}><ChatSidebar /></MemoryRouter>
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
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

  // StrictMode is what main.tsx renders the whole app in, and in development it
  // mounts every component twice to catch effects that aren't idempotent -- that
  // second mount used to ask /bff/user again, which is where the two identical
  // 401 console lines on the landing page came from. Latency is what makes this
  // test mean it: StrictMode's mount/cleanup/remount is one synchronous commit,
  // so only a response that hasn't landed yet leaves a request to share.
  it('asks for the session once even though StrictMode mounts it twice', async () => {
    const fetchMock = mockFetchWithLatency(401)

    renderAt('/', true)

    expect(await screen.findByRole('button', { name: 'Log in to chat' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
