import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { lstat, unlink } from 'node:fs/promises'
import { LocalRecovery } from './localRecovery'
import { missing, writeAtomic } from './storage'
import type { RecoveryAction } from '../bridge'

async function present(path: string) {
  try { await lstat(path); return true } catch (e) { if (missing(e)) return false; throw e }
}

// Only a cold launch can own a recovery session. The marker survives a crash
// during a directory swap, so a normal startup can't seed an empty dataset.
export class RecoverySession {
  private readonly marker: string
  private readonly pause: string
  private readonly store: LocalRecovery
  private preview: Awaited<ReturnType<LocalRecovery['preview']>> | undefined
  private busy = false
  private restarting = false
  private opened = false
  private current = false
  paused = false

  constructor(root: string, version: string, validate: ConstructorParameters<typeof LocalRecovery>[2]) {
    // The host profile may itself be redirected by Windows. Anchor at its
    // physical path once; all links below it are still rejected by the engine.
    root = realpathSync.native(root)
    this.marker = join(root, 'local-recovery-mode')
    this.pause = join(root, 'sync-paused-after-recovery')
    this.store = new LocalRecovery(root, version, validate)
  }

  async boot(requested = false) {
    const interrupted = await this.store.hasPending()
    this.opened = await present(this.marker)
    if (interrupted) await writeAtomic(this.pause, '1')
    if (!this.opened && (requested || interrupted)) {
      if (!interrupted) await this.store.prepare()
      await writeAtomic(this.marker, '1')
      this.opened = true
    }
    this.paused = await present(this.pause)
    return this.opened
  }

  private async transition(path: string, create: boolean, restart: () => void) {
    const existed = await lstat(path).catch(error => {
      if (!missing(error)) throw error
    })
    if (existed && (!existed.isFile() || existed.nlink !== 1)) throw Error('恢复标记无效')
    if (create && !existed) await writeAtomic(path, '1')
    if (!create) await unlink(path)
    try {
      restart()
      this.restarting = true
    } catch (error) {
      if (!create) await writeAtomic(path, '1')
      else if (!existed) await unlink(path)
      throw error
    }
  }

  async request(action: 'enter' | 'resumeSync', restart: () => void) {
    if (this.opened || this.busy || this.restarting) throw Error('请在操作结束后再试')
    this.busy = true
    try {
      if (action === 'enter') {
        await this.store.prepare()
        await this.transition(this.marker, true, restart)
      } else if (action === 'resumeSync' && this.paused) {
        await this.transition(this.pause, false, restart)
      } else throw Error('操作无效')
    } finally { this.busy = false }
  }

  // Run only after download verification, before handing off to the installer.
  // The engine compares the whole source before/after copying. Never publish
  // a moving target; a busy store can be retried when edits have settled.
  async beforeInstall() {
    if (this.busy || this.opened || this.restarting) throw Error('请在操作结束后再试')
    this.busy = true
    try {
      await this.store.backupForUpgrade()
    } catch {
      throw Error('未完成升级前备份，已停止安装。请暂停编辑与外部写入，检查磁盘空间或到全局设置核验数据后重试。')
    } finally { this.busy = false }
  }

  get running() { return this.busy }

  async execute(action: RecoveryAction, id?: string, restart?: () => void) {
    if (!this.opened || this.busy || this.restarting) throw Error('恢复中心不可用或正在工作')
    this.busy = true
    const preview = this.preview
    this.preview = undefined
    try {
      if (action === 'leave') {
        if (!restart) throw Error('操作无效')
        if (await this.store.hasPending()) {
          this.current = false
          await this.store.recoverInterrupted()
          if (await this.store.hasPending()) throw Error('恢复尚未完成')
        }
        await this.transition(this.marker, false, restart)
        this.opened = false
        return { points: [], inaccessible: 0, paused: this.paused, diff: undefined }
      }
      if (!this.current) {
        await this.store.recoverInterrupted()
        this.current = true
      }
      if (action === 'create') await this.store.create()
      else if (action === 'verify' && typeof id === 'string') this.preview = await this.store.preview(id)
      else if (action === 'remove' && typeof id === 'string') await this.store.remove(id)
      else if (action === 'restore' && typeof id === 'string') {
        if (!preview || preview.id !== id) throw Error('请先核验恢复点')
        await this.store.verify(id)
        await writeAtomic(this.pause, '1')
        this.paused = true
        this.current = false
        await this.store.restore(id, preview)
        this.current = true
      } else if (action !== 'list') throw Error('操作无效')
      return { ...await this.store.list(), paused: this.paused, diff: this.preview?.diff }
    } finally { this.busy = false }
  }
}
