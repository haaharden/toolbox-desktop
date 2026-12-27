import { open, rm, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

// Shared by the desktop stores and the standalone CLI. Never hold across network operations.
export async function withFileLock(targetPath, fn) {
  const lockPath = `${targetPath}.lock`
  let handle = null
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      handle = await open(lockPath, 'wx')
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
      const info = await stat(lockPath).catch(() => null)
      if (info && Date.now() - info.mtimeMs > 30_000) {
        await rm(lockPath, { force: true }).catch(() => {})
        continue
      }
      await delay(50 + Math.min(250, attempt * 20))
    }
  }
  if (!handle) throw Error(`Timed out acquiring lock: ${lockPath}`)
  try {
    await handle.writeFile(`${process.pid}:${Date.now()}`, 'utf8')
    return await fn()
  } finally {
    await handle.close().catch(() => {})
    await rm(lockPath, { force: true }).catch(() => {})
  }
}
