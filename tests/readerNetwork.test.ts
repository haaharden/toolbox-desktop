import { EventEmitter } from 'node:events'
import type { LookupAddress } from 'node:dns'
import type { RequestOptions } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import plugin from '../plugins/reader/src/main/index'
import { articleNetwork } from '../plugins/reader/src/main/articleNetwork'

const { dns, request } = vi.hoisted(() => ({ dns: vi.fn(), request: vi.fn() }))
vi.mock('node:dns', () => ({ lookup: dns }))
vi.mock('node:https', () => ({ request }))

function resolveForArticle(answers: LookupAddress[]) {
  const url = new URL('https://news.example/story')
  const options = articleNetwork(url)
  dns.mockImplementationOnce((_host, _opts, done) => done(null, answers))
  return new Promise((resolve, reject) =>
    options.lookup(url.hostname, { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    ),
  )
}
const ipv4 = { family: 4, address: '93.184.216.34' }
const ipv6 = { family: 6, address: '2606:2800:220:1:248:1893:25c8:1946' }

describe('article network policy', () => {
  it('passes every checked public endpoint to the socket in one lookup', async () => {
    expect(articleNetwork(new URL('https://news.example/')).autoSelectFamily).toBe(true)
    await expect(resolveForArticle([ipv6, ipv4])).resolves.toEqual([ipv6, ipv4])
    expect(dns).toHaveBeenCalledTimes(1)
  })
  it('distinguishes no answer from reserved or mixed results without disclosing addresses', async () => {
    await expect(resolveForArticle([])).rejects.toThrow('找不到这个网站')
    for (const address of [
      '198.18.2.33',
      '198.19.255.255',
      '127.0.0.1',
      '10.0.0.1',
      '169.254.1.2',
      '192.168.0.1',
    ]) {
      await expect(resolveForArticle([ipv4, { address, family: 4 }])).rejects.toThrow(
        /^当前网络.*换个网络后重试。$/,
      )
    }
    await expect(resolveForArticle([ipv6, { address: '::1', family: 6 }])).rejects.toThrow('非公网地址')
  })
  it('checks literal targets even when the runtime skips DNS', () => {
    for (const host of ['localhost', '127.0.0.1', '198.18.2.31', '[::1]', '[2001:db8::1]', '[fe80::1]']) {
      expect(() => articleNetwork(new URL('https://' + host))).toThrow('公开网页')
    }
  })
  it('rechecks redirects, keeps the deadline and never sends renderer credentials', async () => {
    request.mockImplementationOnce(
      (_url: URL, options: RequestOptions, respond: (r: EventEmitter) => void) => {
        expect(options.signal).toBeInstanceOf(AbortSignal)
        expect(options.agent).toBe(false)
        expect(options.headers).toEqual({
          'User-Agent': 'Mozilla/5.0 (Toolbox Reader)',
          'Accept-Encoding': 'identity',
        })
        return Object.assign(new EventEmitter(), {
          end() {
            const response = Object.assign(new EventEmitter(), {
              headers: { location: 'https://198.18.2.31/' },
              statusCode: 302,
            })
            respond(response)
            response.emit('end')
          },
        })
      },
    )
    const result = plugin.rpc!.request!(
      { channel: 'article', request: { url: 'https://news.example/a', headers: { Cookie: 'ignored' } } },
      {} as PluginHostContext,
    )
    await expect(result).rejects.toThrow('非公网地址')
    expect(request).toHaveBeenCalledTimes(1)
  })
})
