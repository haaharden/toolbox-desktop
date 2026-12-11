import { base64, bytes64, checked, encoder, parse64 } from './types'
import type { Config, Platform, Request } from './types'
const prefix = 'ToolboxReader-v1-'
const valid = /^[br]-[0-9a-f]{64}$/
export class Remote {
  private files = new Map<string, string>()
  constructor(
    private platform: Platform,
    private config: Config,
    private writer = crypto.randomUUID() as string,
  ) {}
  private request(request: Request) {
    return this.platform.request('remote', { ...request, connection: this.config.connection })
  }
  async list() {
    this.files.clear()
    if (this.config.provider === 'drive') {
      let page = ''
      do {
        const params = new URLSearchParams({
          spaces: 'appDataFolder',
          q: `trashed = false and name contains '${prefix}'`,
          fields: 'nextPageToken,files(id,name)',
          pageSize: '1000',
        })
        if (page) params.set('pageToken', page)
        const data = parse64(checked(await this.request({ url: 'drive/v3/files?' + params })).body)
        for (const f of data.files)
          if (f.name.startsWith(prefix) && valid.test(f.name.slice(prefix.length)) && /^[\w-]+$/.test(f.id))
            this.files.set(f.name.slice(prefix.length), f.id)
        page = data.nextPageToken || ''
      } while (page)
    } else {
      checked(await this.request({ method: 'MKCOL', url: '' }), [405])
      const xml = new TextDecoder().decode(
        bytes64(checked(await this.request({ method: 'PROPFIND', url: '', headers: { Depth: '1' } })).body),
      )
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      if (doc.documentElement.localName !== 'multistatus') throw Error('该地址没有返回 WebDAV 文件列表')
      for (const el of doc.getElementsByTagNameNS('*', 'href')) {
        const name = decodeURIComponent((el.textContent || '').split('/').at(-1) || '')
        if (valid.test(name)) this.files.set(name, name)
      }
    }
    return [...this.files.keys()]
  }
  has(name: string) {
    return this.files.has(name)
  }
  async get(name: string) {
    if (!valid.test(name)) throw Error('书库文件名无效')
    const id = this.files.get(name)
    if (!id) throw Error('远端缺少文件，请在导入设备上重试同步')
    return checked(
      await this.request({ url: this.config.provider === 'drive' ? `drive/v3/files/${id}?alt=media` : name }),
    ).body
  }
  async put(name: string, data: string) {
    if (!valid.test(name)) throw Error('书库文件名无效')
    if (this.has(name)) return
    if (this.config.provider === 'dav') {
      const temporary = `t-${name.slice(2)}-${this.writer}`
      checked(
        await this.request({
          url: temporary,
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: data,
        }),
      )
      // An interrupted PUT can leave a truncated resource. Only publish complete writes.
      const result = checked(
        await this.request({
          url: temporary,
          method: 'MOVE',
          headers: { Destination: name, Overwrite: 'F' },
        }),
        [412],
      )
      if (result.status === 412) checked(await this.request({ url: temporary, method: 'DELETE' }), [404])
      this.files.set(name, name)
    } else {
      const boundary = 'reader_' + crypto.randomUUID().replaceAll('-', '')
      const metadata = { name: prefix + name, parents: ['appDataFolder'] }
      const before = encoder.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      )
      const after = encoder.encode(`\r\n--${boundary}--\r\n`),
        bytes = bytes64(data)
      const body = new Uint8Array(before.length + bytes.length + after.length)
      body.set(before)
      body.set(bytes, before.length)
      body.set(after, before.length + bytes.length)
      const reply = checked(
        await this.request({
          url: 'upload/drive/v3/files?uploadType=multipart&fields=id',
          method: 'POST',
          headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
          body: base64(body),
        }),
      )
      this.files.set(name, parse64(reply.body).id)
    }
  }
}
