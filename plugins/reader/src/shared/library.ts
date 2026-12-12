import { Remote } from './remote'
import { base64, bytes64, hash, json64, jsonBytes, MAX_BYTES, parse64 } from './types'
import type { Appearance, Book, Kind, Platform, Position } from './types'

export type State = Appearance & {
  v: 1
  device: string
  books: Record<string, Book>
  revisions: Record<string, string>
  seen: string[]
  cached: string[]
  last?: string
  archived?: string[]
  removed?: string[]
  sort?: 'recent' | 'title' | 'progress'
  synced?: number
}
export function validBook(value: Book) {
  return (
    value?.v === 1 &&
    /^[a-f0-9]{64}$/.test(value.id) &&
    ['txt', 'epub', 'article'].includes(value.kind) &&
    typeof value.title === 'string' &&
    typeof value.source === 'string' &&
    Number.isSafeInteger(value.stamp) &&
    typeof value.device === 'string' &&
    (value.position === null ||
      (typeof value.position?.anchor === 'string' &&
        typeof value.position.spine === 'string' &&
        Number.isSafeInteger(value.position.paragraph) &&
        Number.isSafeInteger(value.position.offset)))
  )
}
export function wins(next: Book, nextHash: string, old?: Book, oldHash = '') {
  return (
    !old ||
    next.stamp > old.stamp ||
    (next.stamp === old.stamp &&
      (next.device > old.device || (next.device === old.device && nextHash > oldHash)))
  )
}
export class Library {
  private queue = Promise.resolve()
  private constructor(
    readonly platform: Platform,
    readonly state: State,
  ) {}
  static async load(platform: Platform) {
    const saved = await platform.read('shelf')
    const state: State = saved
      ? parse64(saved)
      : {
          v: 1,
          device: crypto.randomUUID(),
          books: {},
          revisions: {},
          seen: [],
          cached: [],
          font: platform.mobile ? 19 : 20,
          width: 36,
        }
    if (state.v !== 1) throw Error('书库版本无法识别，请先升级应用')
    return new Library(platform, state)
  }
  private locked<T>(work: () => Promise<T>) {
    const run = this.queue.then(async () => {
      const before = structuredClone(this.state)
      try {
        return await work()
      } catch (error) {
        // A failed save must not leak a rename, position or deletion into a later sync.
        for (const key of Object.keys(this.state)) Reflect.deleteProperty(this.state, key)
        Object.assign(this.state, before)
        throw error
      }
    })
    this.queue = run.then(
      () => {},
      () => {},
    )
    return run
  }
  private save(change?: import('./types').ShelfChange) {
    return this.platform.write('shelf', json64(this.state), change)
  }
  saveIndex(id: string, save: () => Promise<void>) {
    return this.locked(async () => { if (this.state.books[id]) await save() })
  }
  remove(id: string) {
    return this.locked(async () => {
      if (!this.state.books[id] || !/^[a-f0-9]{64}$/.test(id)) throw Error('书架已变化，请重新打开')
      const before = this.state.removed ?? [], revision = this.state.revisions[id]
      delete this.state.books[id]
      delete this.state.revisions[id]
      if (this.state.last === id) delete this.state.last
      this.state.cached = this.state.cached.filter(x => x !== id)
      this.state.archived = this.state.archived?.filter(x => x !== id)
      this.state.removed = [...before, id]
      await this.save({ before, remove: id, revision })
    })
  }
  allowCloudCopies() {
    return this.locked(async () => {
      const before = this.state.removed ?? []
      this.state.removed = []
      this.state.seen = []
      await this.save({ before })
    })
  }
  private async record(book: Book, before?: string[]) {
    const key = await hash(jsonBytes(book))
    this.state.books[book.id] = book
    this.state.revisions[book.id] = key
    await this.save(before ? { before } : undefined)
  }
  add(kind: Kind, title: string, data: Uint8Array<ArrayBuffer>, source = '') {
    return this.locked(async () => {
      if (data.length > MAX_BYTES) throw Error('请选择 24 MB 以内的书籍')
      const id = await hash(data)
      await this.platform.write('b-' + id, base64(data))
      const before = this.state.removed?.includes(id) ? this.state.removed : undefined
      if (before) {
        this.state.removed = before.filter(x => x !== id)
        this.state.seen = []
      }
      if (this.state.archived) this.state.archived = this.state.archived.filter((x) => x !== id)
      if (!this.state.cached.includes(id)) this.state.cached.push(id)
      if (!this.state.books[id])
        await this.record({
          v: 1,
          id,
          kind,
          title,
          source,
          stamp: before ? 0 : Date.now(),
          device: this.state.device,
          position: null,
        }, before)
      else await this.save()
      return id
    })
  }
  move(id: string, position: Position) {
    const when = Date.now(),
      observed = this.state.books[id]?.stamp ?? 0
    const device = this.state.device
    return this.locked(async () => {
      const book = this.state.books[id]
      if (!book || JSON.stringify(position) === JSON.stringify(book.position)) return
      const stamp = Math.max(when, (book.device === device ? book.stamp : observed) + 1)
      const next = { ...book, position, device, stamp }
      const key = await hash(jsonBytes(next))
      if (wins(next, key, book, this.state.revisions[id])) await this.record(next)
    })
  }
  rename(id: string, name: string) {
    return this.locked(async () => {
      const book = this.state.books[id],
        title = name.trim()
      if (!book || !title || title === book.title) return
      await this.record({
        ...book,
        title,
        device: this.state.device,
        stamp: Math.max(Date.now(), book.stamp + 1),
      })
    })
  }
  prefs(values: Partial<Appearance & Pick<State, 'last' | 'archived' | 'sort'>>) {
    return this.locked(async () => {
      Object.assign(this.state, values)
      await this.save()
    })
  }
  open(id: string) {
    return this.locked(async () => {
      if (!this.state.books[id]) throw Error('本机书目已删除')
      const name = 'b-' + id
      const cached = await this.platform.read(name)
      if (cached) {
        const bytes = bytes64(cached)
        if ((await hash(bytes)) === id) return bytes
      }
      const config = await this.platform.config()
      if (config.provider === 'local') throw Error('本机缺少正文，请连接原同步源下载')
      const remote = new Remote(this.platform, config)
      if (!config.managed) await remote.list()
      const data = config.managed ? await this.platform.cloudBook!(name) : await remote.get(name),
        bytes = bytes64(data)
      if ((await hash(bytes)) !== id) throw Error('下载内容校验失败，请检查服务器并重试')
      await this.platform.write(name, data)
      if (!this.state.cached.includes(id)) this.state.cached.push(id)
      await this.save()
      return bytes
    })
  }
  private syncing?: Promise<void>
  sync(): Promise<void> {
    return (this.syncing ??= this.exchange().finally(() => {
      this.syncing = undefined
    }))
  }
  private async exchange() {
    const config = await this.platform.config()
    if (config.provider === 'local') throw Error('请先在同步设置中连接书库')
    if (config.managed) {
      await this.platform.cloudSync!()
      await this.locked(async () => {
        const { state } = await Library.load(this.platform)
        for (const key of Object.keys(this.state)) Reflect.deleteProperty(this.state, key)
        Object.assign(this.state, state)
      })
      return
    }
    const remote = new Remote(this.platform, config, this.state.device),
      names = await remote.list()
    const seen = new Set(this.state.seen),
      incoming: { book: Book; key: string }[] = []
    for (const name of names) {
      if (!name.startsWith('r-') || seen.has(name)) continue
      const data = await remote.get(name),
        key = await hash(bytes64(data))
      if ('r-' + key !== name) throw Error('书目记录校验失败，请检查远端文件')
      const book = parse64(data) as Book
      if (book.v !== 1) continue
      if (!validBook(book)) throw Error('远端书目格式无效')
      incoming.push({ book, key })
      seen.add(name)
    }
    const books = await this.locked(async () => {
      for (const { book, key } of incoming) {
        if (this.state.removed?.includes(book.id)) continue
        if (wins(book, key, this.state.books[book.id], this.state.revisions[book.id])) {
          this.state.books[book.id] = book
          this.state.revisions[book.id] = key
        }
      }
      this.state.seen = [...seen]
      await this.save()
      return Object.values(this.state.books).map((book) => ({
        book,
        key: 'r-' + this.state.revisions[book.id],
      }))
    })
    for (const { book, key } of books) {
      const current = () => this.state.books[book.id] === book
      if (!current()) continue
      const blob = 'b-' + book.id
      if (remote.has(key) && remote.has(blob)) continue
      if (!remote.has(blob)) {
        const data = await this.platform.read(blob)
        if (!data) throw Error('本机缺少正文，请重新导入后同步')
        if ((await hash(bytes64(data))) !== book.id) throw Error('本地书籍校验失败，请重新导入')
        if (!current()) continue
        await remote.put(blob, data)
      }
      if (!current()) continue
      await remote.put(key, json64(book))
      seen.add(key)
    }
    await this.locked(async () => {
      this.state.synced = Date.now()
      this.state.seen = [...seen]
      await this.save()
    })
  }
}
