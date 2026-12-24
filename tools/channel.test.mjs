import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('projection: both preflight first, never absorb local files, repeatable, byte-identical binary edits', t => {
  const work = mkdtempSync(join(tmpdir(), 'toolbox channels '))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const clients = ['desktop', 'mobile']
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim()
  const init = dir => {
    mkdirSync(dir)
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'config', 'user.name', 'Test')
    git(dir, 'config', 'user.email', 'offline@example.invalid')
    git(dir, 'config', 'core.autocrlf', 'false')
    git(dir, 'config', 'commit.gpgsign', 'false')
  }
  const commit = dir => {
    git(dir, 'add', '--', '.')
    git(dir, 'commit', '-qm', 'fixture')
    return git(dir, 'rev-parse', 'HEAD')
  }
  const root = join(work, 'source')
  init(root)
  mkdirSync(join(root, 'tools'))
  const tool = join(root, 'tools', 'channel.mjs')
  copyFileSync(new URL('./channel.mjs', import.meta.url), tool)
  for (const name of clients) {
    const dir = join(work, name)
    init(dir)
    mkdirSync(join(root, name))
    for (const tree of [dir, join(root, name)]) {
      writeFileSync(join(tree, 'README.md'), 'before')
      writeFileSync(join(tree, 'file.bin'), Buffer.from([0, 1]))
    }
    commit(dir)
    writeFileSync(join(dir, 'README.md'), 'private draft')
    writeFileSync(join(dir, 'local-only'), 'never stage')
  }
  const base = commit(root)
  for (const name of clients) writeFileSync(join(root, name, 'file.bin'), Buffer.from([0, 255]))
  commit(root)
  const project = mode => execFileSync(process.execPath, [tool, mode, base, work], { stdio: 'pipe', windowsHide: true })
  const desktop = join(work, 'desktop'), mobile = join(work, 'mobile')
  const first = git(desktop, 'write-tree')
  project('check')
  git(mobile, 'add', 'README.md')
  assert.throws(() => project('stage'))
  assert.equal(git(desktop, 'write-tree'), first)
  git(mobile, 'restore', '--staged', 'README.md')
  writeFileSync(join(mobile, 'file.bin'), 'uncommitted')
  assert.throws(() => project('stage'))
  assert.equal(git(desktop, 'write-tree'), first)
  git(mobile, 'restore', 'file.bin')
  project('stage')
  project('stage')
  for (const name of clients) {
    const dir = join(work, name)
    assert.equal(git(dir, 'write-tree'), git(root, 'rev-parse', 'HEAD:' + name))
    assert.equal(git(dir, 'diff', '--name-only'), 'README.md')
    assert.equal(git(dir, 'ls-files', '--others'), 'local-only')
  }
  git(desktop, 'commit', '-qm', 'release')
  project('stage')
  writeFileSync(join(root, 'unstaged'), 'no')
  assert.throws(() => project('check'))
})
