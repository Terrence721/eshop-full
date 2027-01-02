import { useState } from 'react'
import { getCurrentUser } from '../api/bff'
import { useNavigate } from 'react-router'
import { apiPost } from '../lib/apiFetch'
import { useAsync } from '../lib/useAsync'

// Mirrors upstream's ChatSidebar.razor but with React + SSE instead of
// SignalR. The container uses `style={{ flex: 1 }}` to fill the full
// sidebar height, which makes the flex-column layout shrink the message
// list and grow the input bar as needed.
export function ChatSidebar() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const navigate = useNavigate()

  interface ChatMessage {
    role: 'user' | 'assistant'
    content: string
    timestamp: number
  }

  // Hand-rolling this as `await getCurrentUser()` inside an effect meant
  // setLoading(false) ran only on a resolved fetch: a rejected or hung
  // /bff/user left the sidebar spinning forever, with the rejection going
  // nowhere (no catch, so no console output either). useAsync settles on
  // every outcome and reports the failure.
  const { data: claims, loading, error } = useAsync(getCurrentUser, [])

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim() || streaming) return

    const msg = input
    setInput('')
    setStreaming(true)
    setMessages(prev => [
      ...prev,
      { role: 'user', content: msg, timestamp: Date.now() }
    ])

    try {
      const response = await apiPost<{ reply: string }>('/api/chat', { body: { Message: msg } })
      setMessages(prev => [
        ...prev,
        { role: 'assistant', content: response.reply, timestamp: Date.now() }
      ])
    } catch (err) {
      console.error('Failed to send message:', err)
      setMessages(prev => [
        ...prev,
        { role: 'assistant', content: 'Sorry, something went wrong.', timestamp: Date.now() }
      ])
    } finally {
      setStreaming(false)
    }
  }

  const handleLogout = () => {
    navigate('/user/logout', { replace: true })
  }

  if (loading) {
    return (
      <div className="sidebar-loading">
        <div className="spinner" />
        <p>Loading...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="sidebar-unauthenticated">
        <p>Failed to load your session.</p>
        <button
          className="action"
          onClick={() => navigate('/user/login', { replace: true })}
        >
          Log in
        </button>
      </div>
    )
  }

  if (!claims) {
    return (
      <div className="sidebar-unauthenticated">
        <button
          className="action"
          onClick={() => navigate('/user/login', { replace: true })}
        >
          Log in to chat
        </button>
      </div>
    )
  }

  const name = claims.find(c => c.type === 'name')?.value || 'User'

  return (
    <div className="chat-sidebar" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      <header className="chat-header" style={{ padding: '1rem', borderBottom: '1px solid #e1e1e1' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: '#2556cb', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {name?.[0].toUpperCase()}
          </div>
          <div>
            <strong>{name}</strong>
            <div style={{ fontSize: '0.875rem', color: '#666' }}>Online</div>
          </div>
        </div>
        <button
          className="action"
          style={{ marginLeft: 'auto', fontSize: '0.875rem', padding: '0.25rem 0.5rem' }}
          onClick={handleLogout}
        >
          Log out
        </button>
      </header>

      <main className="chat-messages" style={{ flex: 1, overflowY: 'auto', padding: '1rem', gap: '1rem', display: 'flex', flexDirection: 'column' }}>
        {messages.map((msg, idx) => (
          <div
            key={idx}
            style={{
              maxWidth: '80%',
              padding: '0.75rem 1rem',
              borderRadius: '1rem',
              background: msg.role === 'user' ? '#2556cb' : '#f1f3f5',
              color: msg.role === 'user' ? '#fff' : '#000',
              alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
              marginBottom: idx === messages.length - 1 && streaming ? '0' : '0.5rem'
            }}
          >
            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{msg.content}</p>
            {msg.role === 'assistant' && idx === messages.length - 1 && streaming && (
              <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#666' }}>
                <span className="cursor" style={{ animation: 'blink 1s infinite' }}>▋</span>
              </div>
            )}
          </div>
        ))}
      </main>

      <form
        className="chat-input"
        style={{ padding: '1rem', borderTop: '1px solid #e1e1e1', display: 'flex', gap: '0.5rem' }}
        onSubmit={handleSend}
      >
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Type a message..."
          disabled={streaming}
          style={{
            flex: 1,
            padding: '0.75rem',
            border: '1px solid #e1e1e1',
            borderRadius: '0.5rem',
            fontSize: '1rem'
          }}
        />
        <button
          type="submit"
          className="action"
          disabled={streaming || !input.trim()}
          style={{
            padding: '0.75rem 1.5rem',
            fontSize: '1rem',
            minWidth: '80px'
          }}
        >
          {streaming ? 'Sending...' : 'Send'}
        </button>
      </form>
    </div>
  )
}