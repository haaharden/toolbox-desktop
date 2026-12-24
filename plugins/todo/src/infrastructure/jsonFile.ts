import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

export async function read(path: string) {
  try { return await readFile(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}

export async function replace(path: string, body: string | Uint8Array, check?: () => void) {
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, body, { flush: true })
    // Windows can briefly deny replacement while a list refresh still holds the file.
    // Retry the atomic rename only, and always recheck cancellation before committing.
    for (let attempt = 0; ; attempt++) {
      check?.()
      try { await rename(temp, path); return }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
        await delay(15 * 2 ** attempt)
      }
    }
  } finally { await rm(temp, { force: true }) }
}

export type JsonCache<T> = { ino: number; mtimeMs: number; size: number; doc: T; body: string }

export async function loadJson<T>(
  path: string, decode: (value: unknown) => T, empty: () => T,
  getCache: () => JsonCache<T> | undefined, setCache: (entry: JsonCache<T> | undefined) => void,
): Promise<T> {
  const info = await stat(path).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  })
  if (info) {
    // A concurrent commit or watcher may have refreshed the cache during stat.
    const cache = getCache()
    if (cache && info.ino > 0 && info.ino === cache.ino
      && info.mtimeMs === cache.mtimeMs && info.size === cache.size) return cache.doc
    const raw = await read(path)
    if (raw) {
      const text = new TextDecoder('utf8', { fatal: true }).decode(raw)
      const doc = decode(JSON.parse(text))
      setCache({ ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc, body: JSON.stringify(doc) })
      return doc
    }
  }
  setCache(undefined)
  return empty()
}
