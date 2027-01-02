import { vi } from 'vitest'

interface StubbedResponse {
  status: number
  body?: unknown
}

function toResponse({ status, body }: StubbedResponse) {
  return { ok: status >= 200 && status < 300, status, json: vi.fn().mockResolvedValue(body) }
}

// Shared across every api/*.ts test file -- each one only ever needs to
// stub a single fetch() call's status/body per test case.
export function mockFetchOnce(status: number, body?: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(toResponse({ status, body }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// For a page component that makes more than one distinct fetch() call in a
// single test (e.g. an initial GET on mount, then a POST on submit that
// needs a different response) -- responses are consumed in order, one per
// call, and the last one repeats for any further calls.
export function mockFetchSequence(...responses: StubbedResponse[]) {
  const fetchMock = vi.fn()
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(toResponse(response))
  }
  if (responses.length > 0) {
    fetchMock.mockResolvedValue(toResponse(responses[responses.length - 1]))
  }
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Resolves the stubbed response in a later task instead of immediately, the
// way a real network round-trip does. Needed whenever a test asserts on
// *how many* fetches happen rather than on what one fetch returned: a mock
// that resolves at once lets the response land inside the same microtask
// flush as React's StrictMode mount/cleanup/remount, so the second mount
// never sees a request already in flight and the counts come out wrong.
export function mockFetchWithLatency(status: number, body?: unknown, delayMs = 20) {
  const fetchMock = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        setTimeout(() => resolve(toResponse({ status, body }) as unknown as Response), delayMs)
      }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// For a page that renders independent components each fetching their own
// endpoint on mount -- their effects fire in React's own scheduling order,
// not the order a test happens to list responses in, so
// mockFetchSequence's positional matching isn't reliable here. Dispatches
// by the exact request path instead.
export function mockFetchByUrl(responses: Record<string, StubbedResponse>) {
  const fetchMock = vi.fn((url: string) => {
    const response = responses[url]
    if (!response) {
      throw new Error(`mockFetchByUrl: no stubbed response for ${url}`)
    }
    return Promise.resolve(toResponse(response))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
