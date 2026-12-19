import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { PluginHostContext } from '@toolbox/sdk'
import { pendingPhoto, type Meal } from '../shared'

type Preferences = { enabled: boolean; skipped: string; sent: string }
const notificationKey = (slot: string) => 'meals:photo:' + slot

// Nothing here launches a window. Only a currently valid, explicit notification click
// asks the host to open the plugin. Delivery and skip decisions stay on this device.
export class MealReminders {
  private state: Preferences = { enabled:false, skipped:'', sent:'' }
  private active = ''
  private clicked?: { key: string; until: number }
  private stopped = false
  private timer?: ReturnType<typeof setTimeout>
  private tail = Promise.resolve()
  private failed = false
  constructor(private ctx: PluginHostContext, private file: string,
    private list: () => Promise<Meal[]>, private work: () => boolean,
    private clock: () => Date = () => new Date()) {}

  async start() {
    try {
      const saved = JSON.parse(await readFile(this.file,'utf8'))
      if (typeof saved?.enabled === 'boolean' && typeof saved.skipped === 'string' && typeof saved.sent === 'string')
        this.state = saved
    } catch { /* first launch or damaged file: no external notifications */ }
    this.active = this.state.sent
    this.refresh()
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.cancel()
    return this.tail
  }
  cancel() {
    this.clicked = undefined
    if (this.active) this.ctx.dismissNotifications?.(new Set([notificationKey(this.active)]))
    this.active = ''
  }
  private queue(job: () => Promise<void>) {
    const run = this.tail.then(job)
    this.tail = run.catch(() => this.cancel())
    return run
  }
  private async persist(change: Partial<Preferences>) {
    const next = { ...this.state, ...change }
    const temp = this.file + '.' + randomUUID()
    try {
      await writeFile(temp, JSON.stringify(next), { flag:'wx', flush:true })
      await rename(temp, this.file)
      this.state = next
    } finally { await rm(temp,{force:true}) }
  }
  canAttach(token: string) {
    return !this.work() && !this.stopped && token !== this.state.skipped
  }
  async current() {
    if (this.work() || this.stopped) return null
    const rows = await this.list()
    if (this.work() || this.stopped) return null
    const due = pendingPhoto(rows,this.state.skipped,this.clock())
    return { due, enabled:this.state.enabled, failed:this.failed }
  }
  // One short-lived request per explicit toast click. The renderer cannot pass a path.
  async pickPhoto(key: unknown, hasNotes: () => Promise<boolean>) {
    const click = this.clicked
    if (!click || click.key !== key || click.until < this.clock().getTime()) return null
    this.clicked = undefined
    const due = (await this.current())?.due
    if (!due || due.key !== key || due.cards.length > 1 || await hasNotes() || !this.canAttach(due.key)) return null
    const photo = await this.ctx.window.pickImage?.()
    if (!photo || (await this.current())?.due?.key !== key) return null
    return { ...photo, card: due.cards[0] }
  }

  async set(enabled: unknown) {
    if (typeof enabled !== 'boolean') throw Error('请确认本机拍餐通知设置')
    await this.queue(async () => {
      if (this.work() || this.stopped) throw Error('当前视图不可用')
      await this.persist({enabled})
      this.failed = false
      if (!enabled) this.cancel()
    })
    this.refresh()
  }
  async skip(token: unknown) {
    await this.queue(async () => {
      const due = (await this.current())?.due
      if (!due || due.key !== token) throw Error('本餐已失效')
      await this.persist({ skipped:due.key })
      this.cancel()
    })
    this.ctx.emit('mealPromptChanged',null)
  }
  refresh() {
    if (this.stopped) return
    // The next local slot and foreground/resume events suffice even after sleep.
    clearTimeout(this.timer)
    const now = this.clock()
    const next = new Date(now)
    next.setHours([5, 11, 16, 21].find(hour => hour > now.getHours()) ?? 29, 0, 0, 0)
    this.timer = setTimeout(() => this.refresh(), Math.max(1000, next.getTime() - now.getTime()))
    this.timer.unref()
    this.ctx.emit('mealPromptChanged',null)
    void this.queue(async () => {
      if (!this.state.enabled || this.work() || this.stopped) { this.cancel(); return }
      const due = (await this.current())?.due
      if (!due || (this.active && due.key !== this.active)) this.cancel()
      if (!due || due.key === this.state.sent) return
      await this.persist({sent:due.key})
      if ((await this.current())?.due?.key !== due.key) return
      this.active = due.key
      const failed = () => {
        if (this.active !== due.key) return
        this.failed = true
        this.active = ''
        this.ctx.emit('mealPromptChanged',null)
      }
      try {
        this.ctx.notify({key:notificationKey(due.key), title:'ToolboxNext', body:'该记录这一餐了，点击选择餐照。', onFailed:failed,
          onClick: () => {
            void this.queue(async () => {
              if ((await this.current())?.due?.key !== due.key || this.active !== due.key || this.work()) return
              this.cancel()
              this.clicked = { key: due.key, until: this.clock().getTime() + 15_000 }
              this.ctx.window.focusPlugin(this.ctx.pluginId)
              this.ctx.emit('navigate',{domain:'meals',photoKey:due.key})
            })
          },
        })
      } catch { failed() }
    })
  }
}
