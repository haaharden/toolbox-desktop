import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LocalRecovery } from '../apps/host/src/main/localRecovery'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename), writeFile: vi.fn(fs.writeFile) }
})

let profile: string, live: string, root: string, pending: string, engine: LocalRecovery
const json = (dir: string) => join(dir, 'todo.json')
const payload = (id: string) => join(root, id, 'data')
const attachment = (dir: string) => join(dir, '附件', 'photo.bin')
const original = '{"n":1}', changed = '{"n":2}'
const binary = Buffer.alloc(256 * 1024 + 7, 0xfe)
async function validate(dir: string) {
  if (!Number.isInteger(JSON.parse(await readFile(json(dir), 'utf8')).n)) throw new Error('invalid todo')
}
const restart = () => new LocalRecovery(profile, '1.0', validate)

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'local-recovery-'))
  live = join(profile, 'plugins', 'todo', 'data')
  root = join(profile, 'local-recovery')
  pending = join(root, 'pending')
  await mkdir(join(live, '附件', 'empty'), { recursive: true })
  await writeFile(json(live), original)
  await writeFile(attachment(live), binary)
  engine = restart()
})

afterEach(async () => {
  vi.resetAllMocks()
  await rm(profile, { recursive: true, force: true })
})

it('round trips only todo data, including empty folders and independent binary copies', async () => {
  const secret = join(profile, 'secret.dpapi'), drive = join(live, '..', 'drive.json')
  await writeFile(secret, 'private')
  await writeFile(drive, 'token')
  const point = await engine.create('upgrade')
  expect(point).toMatchObject({ kind: 'upgrade', version: '1.0', files: 2, bytes: binary.length + original.length })
  expect(await engine.verify(point.id)).toEqual(point)
  expect(await readdir(payload(point.id))).toEqual(['todo.json', '附件'])
  await writeFile(json(live), changed)
  await writeFile(attachment(live), 'other')
  await writeFile(join(live, 'extra'), 'extra')
  await engine.restore(point.id)
  expect(await readFile(attachment(live))).toEqual(binary)
  expect(await readdir(join(live, '附件', 'empty'))).toEqual([])
  expect(await readdir(live)).toEqual(['todo.json', '附件'])
  expect(await readFile(secret, 'utf8')).toBe('private')
  expect(await readFile(drive, 'utf8')).toBe('token')
  const backup = (await engine.list()).points.find(p => p.kind === 'before-restore')!
  await engine.restore(backup.id)
  expect(await readFile(json(live), 'utf8')).toBe(changed)
  expect(await readFile(attachment(live), 'utf8')).toBe('other')
  expect(await engine.verify(point.id)).toEqual(point)
  expect((await engine.list()).points).toHaveLength(3)
  await engine.remove(point.id)
  await engine.remove(point.id)
  expect((await engine.list()).points).toHaveLength(2)
})

it.each(['extra', 'missing', 'hash', 'manifest', 'path'])('rejects %s tampering before touching live', async problem => {
  const { id } = await engine.create()
  const dir = payload(id)
  if (problem === 'extra') await writeFile(join(dir, 'extra'), '')
  if (problem === 'missing') await rm(attachment(dir))
  if (problem === 'hash') await writeFile(json(dir), changed)
  if (problem === 'path') await rename(attachment(dir), join(dir, 'photo.bin'))
  if (problem === 'manifest') {
    const path = join(root, id, 'manifest.json')
    const data = JSON.parse(await readFile(path, 'utf8'))
    data.entries[0].path = '../secret'
    await writeFile(path, JSON.stringify(data))
  }
  await expect(engine.verify(id)).rejects.toThrow()
  await expect(engine.restore(id)).rejects.toThrow()
  expect(await readFile(json(live), 'utf8')).toBe(original)
  expect(await readdir(root)).toEqual([id])
})

it('keeps good points accessible when a different manifest is damaged', async () => {
  const good = await engine.create()
  const bad = await engine.create()
  await writeFile(join(root, bad.id, 'manifest.json'), '{}')
  expect(await engine.list()).toEqual({ points: [good], inaccessible: 1 })
  await expect(engine.verify(bad.id)).rejects.toThrow()
  await engine.restore(good.id)
})

it('isolates unreadable manifest types and linked points without following them', async () => {
  const good = await engine.create()
  const bad = await engine.create()
  const manifest = join(root, bad.id, 'manifest.json')
  await rm(manifest)
  await mkdir(manifest)
  const linked = 'a'.repeat(64)
  await symlink(join(root, good.id), join(root, linked), 'junction')
  expect(await engine.list()).toEqual({ points: [good], inaccessible: 2 })
  for (const id of [bad.id, linked]) {
    await expect(engine.verify(id)).rejects.toThrow()
    await expect(engine.restore(id)).rejects.toThrow()
  }
  await expect(engine.remove(linked)).rejects.toThrow()
  expect(await engine.verify(good.id)).toEqual(good)
})

it('rejects noncanonical ids for every operation', async () => {
  const { id } = await engine.create()
  for (const bad of ['..', live, '../plugins', `..\\local-recovery\\${id}`, id + ':stream', id.toUpperCase(), 'pending']) {
    await expect(engine.verify(bad)).rejects.toThrow()
    await expect(engine.restore(bad)).rejects.toThrow()
    await expect(engine.remove(bad)).rejects.toThrow()
  }
  expect((await engine.list()).points).toHaveLength(1)
})

it('rejects invalid manual points but retains exact corrupt bytes before recovery', async () => {
  const point = await engine.create()
  const corrupt = Buffer.from([0xff, 0x00, 0xfe])
  await writeFile(json(live), corrupt)
  await expect(engine.create()).rejects.toThrow()
  await engine.restore(point.id)
  const raw = (await engine.list()).points.find(p => p.kind === 'before-restore')!
  expect(await readFile(json(payload(raw.id)))).toEqual(corrupt)
  await expect(engine.verify(raw.id)).rejects.toThrow()
  await expect(engine.restore(raw.id)).rejects.toThrow()
  expect(await readFile(json(live), 'utf8')).toBe(original)
})

it('rejects empty trees even without domain checks and restores with missing parents', async () => {
  const point = await engine.create()
  await rm(live, { recursive: true })
  await mkdir(live)
  await expect(new LocalRecovery(profile, '1', async () => {}).create()).rejects.toThrow()
  await rm(join(profile, 'plugins'), { recursive: true })
  await engine.restore(point.id)
  expect(await readFile(json(live), 'utf8')).toBe(original)
  expect((await engine.list()).points).toEqual([point])
})

it.each(['source', 'copy'])('detects same-size mutation of %s during validation', async which => {
  const point = await engine.create()
  const racing = new LocalRecovery(profile, '1', async dir => {
    await validate(dir)
    await writeFile(json(which === 'copy' ? dir : live), changed)
  })
  await expect(racing.create()).rejects.toThrow()
  expect((await engine.list()).points).toEqual([point])
  await writeFile(json(live), original)
  await expect(racing.restore(point.id)).rejects.toThrow()
  expect(await readFile(json(live), 'utf8')).toBe(which === 'copy' ? original : changed)
  expect(await engine.verify(point.id)).toEqual(point)
})

it('refuses junctions in both parent chains and inside payloads, and hard-linked files', async () => {
  const point = await engine.create()
  const outside = join(profile, 'outside')
  await mkdir(outside)
  await writeFile(json(outside), 'secret')
  await link(json(outside), join(live, 'linked'))
  await expect(engine.create()).rejects.toThrow()
  await rm(join(live, 'linked'))
  await symlink(outside, join(payload(point.id), 'redirect'), 'junction')
  await expect(engine.verify(point.id)).rejects.toThrow()
  await expect(engine.restore(point.id)).rejects.toThrow()
  await expect(engine.remove(point.id)).rejects.toThrow()
  await rename(join(profile, 'plugins'), join(profile, 'saved'))
  await symlink(join(profile, 'saved'), join(profile, 'plugins'), 'junction')
  await expect(engine.create()).rejects.toThrow()
  await rename(root, join(profile, 'points'))
  await symlink(join(profile, 'points'), root, 'junction')
  await expect(engine.remove(point.id)).rejects.toThrow()
  expect(await readFile(json(outside), 'utf8')).toBe('secret')
})

it('does not publish a partial point or switch after ENOSPC', async () => {
  const point = await engine.create()
  await writeFile(json(live), changed)
  vi.mocked(writeFile).mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'ENOSPC' }))
  await expect(engine.restore(point.id)).rejects.toMatchObject({ code: 'ENOSPC' })
  expect(await readdir(root)).toEqual([point.id])
  expect(await readFile(json(live), 'utf8')).toBe(changed)
  await engine.restore(point.id)
})

async function interrupt(at: 'switch' | 'rollback' | 'cleanup') {
  const point = await engine.create()
  await writeFile(json(live), changed)
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (at === 'cleanup' ? from === pending : from === join(pending, 'next') || (at === 'rollback' && from === join(pending, 'old'))) {
      throw new Error('locked')
    }
    await fs.rename(from, to)
  })
  await expect(engine.restore(point.id)).rejects.toThrow('locked')
  vi.mocked(rename).mockReset()
  return point
}

it('rolls back a failed switch immediately and allows retry', async () => {
  const point = await interrupt('switch')
  expect(await readFile(json(live), 'utf8')).toBe(changed)
  await engine.restore(point.id)
  expect(await readFile(json(live), 'utf8')).toBe(original)
})

it.each(['rollback', 'cleanup'] as const)('restarts safely after interrupted %s', async at => {
  const point = await interrupt(at)
  await expect(engine.remove(point.id)).rejects.toThrow()
  await restart().recoverInterrupted()
  await restart().recoverInterrupted()
  expect(await readFile(json(live), 'utf8')).toBe(at === 'rollback' ? changed : original)
  const backup = (await engine.list()).points.find(p => p.kind === 'before-restore')!
  expect(await readFile(json(payload(backup.id)), 'utf8')).toBe(changed)
})

it('finishes a pending install when no previous live directory existed', async () => {
  const point = await engine.create()
  await rm(live, { recursive: true })
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === live) throw new Error('locked')
    await fs.rename(from, to)
  })
  await expect(engine.restore(point.id)).rejects.toThrow('locked')
  vi.mocked(rename).mockReset()
  await restart().recoverInterrupted()
  expect(await readFile(json(live), 'utf8')).toBe(original)
  expect((await engine.list()).points).toEqual([point])
})

it('blocks startup rather than guessing if live reappeared between renames', async () => {
  await interrupt('rollback')
  await mkdir(live)
  await expect(restart().recoverInterrupted()).rejects.toThrow()
  expect(await readFile(json(join(pending, 'old')), 'utf8')).toBe(changed)
  expect(await readdir(live)).toEqual([])
})
