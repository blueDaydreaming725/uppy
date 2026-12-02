import { network } from 'virtual:msw'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'

import RequestClient from '../../lib/companion-client/RequestClient.js'
import Uppy from '../../lib/index.js'

network.configure({ context: { quiet: true } })
await network.enable()

afterEach(() => network.resetHandlers())

describe('RequestClient', () => {
  it('has a hostname without trailing slash', () => {
    const mockCore = { getState: () => ({}) } as any
    const a = new RequestClient(mockCore, {
      companionUrl: 'http://companion.uppy.io',
    })
    const b = new RequestClient(mockCore, {
      companionUrl: 'http://companion.uppy.io/',
    })

    expect(a.hostname).toBe('http://companion.uppy.io')
    expect(b.hostname).toBe('http://companion.uppy.io')
  })

  it('skips host discovery as well as response hooks with skipPostResponse', async () => {
    using uppy = new Uppy()
    const client = new RequestClient(uppy, {
      companionUrl: 'http://companion.test',
    })
    using responseHook = vi.spyOn(client, 'onReceiveResponse')
    network.use(
      http.get('http://companion.test/test', () =>
        HttpResponse.json(
          {},
          { headers: { 'i-am': 'http://discovered.test' } },
        ),
      ),
    )
    await client.get('test', { skipPostResponse: true })
    expect(responseHook).not.toHaveBeenCalled()
    expect(client.hostname).toBe('http://companion.test')
  })

  it.each([
    {
      name: 'non-retryable user-facing response',
      responses: [
        { status: 413, body: { message: 'The upload was refused.' } },
      ],
      requests: 1,
      errorName: 'UserFacingApiError',
    },
    {
      name: 'retryable user-facing response',
      responses: [
        { status: 429, body: { message: 'Slow down.' } },
        { status: 413, body: {} },
      ],
      requests: 2,
      errorName: 'HttpError',
    },
  ])(
    'handles a $name according to the token retry policy',
    async ({ responses, requests, errorName }) => {
      using uppy = new Uppy()
      const client = new RequestClient(uppy, {
        companionUrl: 'http://companion.test',
      })
      const file = {
        id: 'remote-file',
        remote: { url: 'url/get', body: {} },
      } as any
      using _getFile = vi.spyOn(uppy, 'getFile').mockReturnValue(file)
      const onError = vi.fn()
      uppy.on('upload-error', onError)
      let requestCount = 0
      network.use(
        http.post('http://companion.test/url/get', () => {
          const response = responses[requestCount++]
          return HttpResponse.json(response.body, { status: response.status })
        }),
      )
      const queue = {
        wrapPromiseFunction: (fn: () => Promise<void>) => () => ({
          abortOn: fn,
        }),
      }

      const upload = client.uploadRemoteFile(
        file,
        {},
        {
          signal: new AbortController().signal,
          getQueue: () => queue,
        },
      )
      await expect(upload).rejects.toMatchObject({ name: errorName })

      expect(requestCount).toBe(requests)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0]).toBe(file)
      expect(onError.mock.calls[0][1]).toMatchObject({ name: errorName })
      if (errorName === 'UserFacingApiError') {
        expect(onError.mock.calls[0][1].message).toBe('The upload was refused.')
      }
    },
  )
})

describe('Companion self-identification', () => {
  /** Answers each request, at whichever instance, with the next `i-am` value. */
  function serveIAm(...values: Array<string | undefined>) {
    network.use(
      http.get('*/test', () => {
        const value = values.shift()
        return HttpResponse.json(
          {},
          value === undefined ? {} : { headers: { 'i-am': value } },
        )
      }),
    )
  }

  it.each([
    'javascript:alert(document.domain)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    '//relative.example',
    'not a URL',
    'https://user:password@instance.test',
  ])(
    'ignores unsafe i-am value %s and retains the last valid instance',
    async (value) => {
      using uppy = new Uppy()
      const client = new RequestClient(uppy, {
        companionUrl: 'https://companion.test',
      })
      serveIAm('https://instance.test/companion', value)
      await client.get('test')
      expect(client.hostname).toBe('https://instance.test/companion')
      await client.get('test')
      expect(client.hostname).toBe('https://instance.test/companion')
    },
  )

  it('keeps sticky HTTP(S) instances and path prefixes', async () => {
    using uppy = new Uppy()
    const client = new RequestClient(uppy, {
      companionUrl: 'https://companion.test',
    })
    serveIAm('http://instance.test:3020/companion/', undefined)
    await client.get('test')
    expect(client.hostname).toBe('http://instance.test:3020/companion')
    await client.get('test')
    expect(client.hostname).toBe('http://instance.test:3020/companion')
  })
})
