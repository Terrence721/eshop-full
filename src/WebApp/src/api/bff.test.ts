import { describe, expect, it } from 'vitest'
import { mockFetchOnce, mockFetchSequence } from '../test/mockFetch'
import { getCurrentUser } from './bff'

describe('getCurrentUser', () => {
  it('resolves with the claims array on success', async () => {
    mockFetchOnce(200, [{ type: 'name', value: 'alice' }])

    await expect(getCurrentUser()).resolves.toEqual([{ type: 'name', value: 'alice' }])
  })

  it('resolves with null when unauthenticated', async () => {
    mockFetchOnce(401)

    await expect(getCurrentUser()).resolves.toBeNull()
  })

  it('throws for an unexpected failure status', async () => {
    mockFetchOnce(500)

    await expect(getCurrentUser()).rejects.toThrow('GET /bff/user failed: 500')
  })

  // The second request would resolve to the *second* stub, which is how a
  // test notices the sharing: callers that mount together all get answer #1.
  it('shares one request between callers that overlap', async () => {
    const fetchMock = mockFetchSequence({ status: 401 }, { status: 200, body: [{ type: 'name', value: 'alice' }] })

    const [first, second] = await Promise.all([getCurrentUser(), getCurrentUser()])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(first).toBeNull()
    expect(second).toBeNull()
  })

  // Not a cache: a caller that mounts after the request settled asks again,
  // so a login or logout shows up on the next page rather than being masked
  // by claims read before it happened.
  it('asks again for a caller that mounts after the request settled', async () => {
    const fetchMock = mockFetchSequence({ status: 401 }, { status: 200, body: [{ type: 'name', value: 'alice' }] })

    const before = await getCurrentUser()
    const after = await getCurrentUser()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(before).toBeNull()
    expect(after).toEqual([{ type: 'name', value: 'alice' }])
  })
})
