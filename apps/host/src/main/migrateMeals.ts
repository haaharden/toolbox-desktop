import { lstat, readdir, rename, rmdir } from 'node:fs/promises'
import { join } from 'node:path'

async function directory(path: string) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) return false
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('饮食数据路径异常，请检查目录或链接')
  return true
}

// Run before opening either store. A same-volume rename moves the metadata
// and every original JPEG together, with no change to the cloud checkpoint.
export async function migrateMeals(root: string, dataDir: string) {
  const plugins = join(root, 'plugins')
  const old = join(plugins, 'meals')
  const source = join(old, 'data')
  const target = join(dataDir, 'meals')
  if (!await directory(plugins) || !await directory(old) || !await directory(source)) return
  await directory(join(plugins, 'todo'))
  await directory(dataDir)
  if (await directory(target)) {
    if ((await readdir(source)).length === 0) return
    if ((await readdir(target)).length) throw Error('两处均有饮食数据，已保留两个目录，请核对后重试')
    await rmdir(target)
  }
  await rename(source, target)
  // Only an empty obsolete container can be removed. A leftover cannot undo the move.
  await rmdir(old).catch(() => {})
}
