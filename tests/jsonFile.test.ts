import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadJson, read, replace, type JsonCache } from '../plugins/todo/src/infrastructure/jsonFile'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, readFile: vi.fn(fs.readFile), rename: vi.fn(fs.rename) }
})

let dir: string, file: string
let cache: JsonCache<number[]> | undefined
const load = () => loadJson(file, value => [Number(value)], () => [], () => cache, entry => { cache = entry })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'todo-json-'))
  file = join(dir, 'data.json')
  cache = undefined
})
afterEach(async () => {
  vi.clearAllMocks()
  await rm(dir, { recursive: true, force: true })
})

it('caches the decoded body only for matching positive inode, mtime and size', async () => {
  await writeFile(file, ' 1 ')
  const doc = await load()
  expect(cache?.body).toBe('[1]')
  if (cache!.ino > 0) expect(await load()).toBe(doc)
  for (const key of ['ino', 'mtimeMs', 'size'] as const) {
    const previous = cache!.doc
    cache![key] = -1
    expect(await load()).not.toBe(previous)
  }
})

it('clears stale state on absence, including removal between stat and read', async () => {
  await writeFile(file, '1')
  await load()
  cache!.size = -1
  vi.mocked(readFile).mockImplementationOnce(async () => {
    await rm(file)
    throw Object.assign(Error('removed'), { code: 'ENOENT' })
  })
  expect(await load()).toEqual([])
  expect(cache).toBeUndefined()
  expect(await read(file)).toBeUndefined()
  expect(await load()).toEqual([])
})

it('propagates non-ENOENT errors and invalid UTF-8 or JSON without replacing cache', async () => {
  await writeFile(file, '1')
  await load()
  const previous = cache
  await writeFile(file, Buffer.from([34, 255, 34]))
  vi.mocked(readFile).mockRejectedValueOnce(Object.assign(Error('denied'), { code: 'EACCES' }))
  await expect(load()).rejects.toThrow('denied')
  await expect(load()).rejects.toThrow()
  await writeFile(file, '{]')
  await expect(load()).rejects.toThrow(SyntaxError)
  expect(cache).toBe(previous)
})

it('rechecks cancellation before retrying rename and removes the temporary file', async () => {
  await writeFile(file, 'old')
  vi.mocked(rename).mockRejectedValueOnce({ code: 'EBUSY' })
  const check = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error('cancelled') })
  await expect(replace(file, 'new', check)).rejects.toThrow('cancelled')
  expect(rename).toHaveBeenCalledTimes(1)
  expect(await readFile(file, 'utf8')).toBe('old')
  expect(await readdir(dir)).toEqual(['data.json'])
})

it('retries transient failures for binary writes but not permanent errors', async () => {
  vi.mocked(rename).mockRejectedValueOnce({ code: 'EPERM' })
  const bytes = Buffer.from([255, 0])
  await replace(file, bytes)
  vi.mocked(rename).mockRejectedValueOnce({ code: 'EIO' })
  await expect(replace(file, 'new')).rejects.toMatchObject({ code: 'EIO' })
  expect(rename).toHaveBeenCalledTimes(3)
  expect(await read(file)).toEqual(bytes)
  expect(await readdir(dir)).toEqual(['data.json'])
})
