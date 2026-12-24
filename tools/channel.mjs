// Project one reviewed unified commit to the two existing release checkouts.
// No remote access, staging unrelated files, clean/reset, version changes or tag operations.
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const git = (cwd, args, input) => execFileSync('git', args, {
  cwd, input, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 64 * 1024 * 1024,
})
const query = (cwd, ...args) => git(cwd, args).toString('utf8').trim()
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))

function prepare(channel, parent, base) {
  const dir = realpathSync(join(parent, channel))
  assert.equal(realpathSync(query(dir, 'rev-parse', '--show-toplevel')), dir, channel + ': not a separate checkout')
  assert.notEqual(dir, root)
  assert.equal(query(dir, 'branch', '--show-current'), 'main', channel + ': expected main')
  git(dir, ['diff', '--quiet', '--', '.', ':!AGENTS.md', ':!README.md', ':!docs/architecture.md'])
  const from = query(root, 'rev-parse', base + ':' + channel)
  const to = query(root, 'rev-parse', 'HEAD:' + channel)
  for (const tree of [from, to]) assert.equal(query(root, 'cat-file', '-t', tree), 'tree')
  const live = query(dir, 'rev-parse', 'HEAD^{tree}')
  const index = query(dir, 'write-tree')
  assert(live === from || live === to, channel + ': channel has diverged, reconcile in unified first')
  const files = query(root, 'diff', '--no-renames', '--name-status', from, to)
  console.log(channel, from, '->', to, '\n' + files)
  if (index === to) {
    // Includes an already committed channel and a resume after staging the first half.
    if (from !== to) {
      const paths = git(root, ['diff', '-z', '--name-only', '--no-renames', from, to]).toString().split('\0').filter(Boolean)
      git(dir, ['--literal-pathspecs', 'diff', '--quiet', '--', ...paths])
    }
    return () => {}
  }
  assert.equal(index, live, channel + ': refusing to combine with an unrelated index')
  const patch = git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--binary',
    '--full-index', '--src-prefix=a/', '--dst-prefix=b/', from, to])
  const apply = ['apply', '--index', '--whitespace=nowarn']
  git(dir, [...apply, '--check'], patch)
  return () => {
    assert.equal(query(dir, 'write-tree'), from)
    git(dir, apply, patch)
    assert.equal(query(dir, 'write-tree'), to, channel + ': unexpected projected tree; do not release')
  }
}

const [mode, base, parent, ...extra] = process.argv.slice(2)
assert(['check', 'stage'].includes(mode) && /^[0-9a-f]{40}$/.test(base) && parent && !extra.length,
  'Usage: node tools/channel.mjs check|stage <prior unified commit SHA> <directory containing both release repos>')
assert.equal(query(root, 'status', '--porcelain', '--untracked-files=normal'), '', 'Commit and review changes first')
git(root, ['merge-base', '--is-ancestor', base, 'HEAD'])
const jobs = ['desktop', 'mobile'].map(name => prepare(name, resolve(parent), base))
// Preflight BOTH before the first write. Interrupted runs can be repeated from the same base.
if (mode === 'stage') for (const apply of jobs) apply()
console.log(mode === 'stage' ? 'Both channel indexes match the unified subtrees.' : 'Both channels ready; nothing staged.')
