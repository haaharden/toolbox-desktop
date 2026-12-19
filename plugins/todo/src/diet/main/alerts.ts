import type { PluginHostContext } from '@toolbox/sdk'
import { checkMeal, localSlot, timedNotices, type DietGuideData } from '../shared'

type LocalAlerts = { enabled: string[]; sent: string[] }
const key = (id: string) => 'diet:' + id

// Timed notifications are device preferences. Never persist a schedule in the OS or the cloud.
export class DietAlerts {
  private queue = Promise.resolve()
  private prefs: LocalAlerts = { enabled: [], sent: [] }
  private active = new Map<string, string>()
  private stopped = false
  denied = false
  get enabled() { return this.prefs.enabled }

  constructor(
    private readonly ctx: PluginHostContext,
    private readonly work: () => boolean,
    private readonly save: (body: string) => Promise<void>,
  ) {}

  load(raw?: string) {
    if (!raw) return
    try {
      const p = JSON.parse(raw)
      if ([p.enabled, p.sent].every(a => Array.isArray(a) && a.every(v => typeof v === 'string'))) this.prefs = p
    } catch { /* corrupt local preferences must fail closed */ }
  }

  cancel(id?: string) {
    const ids = id ? [id] : [...this.active.keys()]
    ids.forEach(i => this.active.delete(i))
    if (ids.length) this.ctx.dismissNotifications?.(new Set(ids.map(key)))
  }

  stop() { this.stopped = true; this.cancel(); return this.queue }
  private run(job: () => Promise<void>) {
    const result = this.queue.then(job)
    this.queue = result.catch(() => {})
    return result
  }
  set(id: string, enabled: boolean) {
    this.cancel(id)
    return this.run(async () => {
      const ids = new Set(this.enabled)
      if (enabled) ids.add(id)
      else ids.delete(id)
      const next = { ...this.prefs, enabled: [...ids] }
      await this.save(JSON.stringify(next))
      this.prefs = next
      if (enabled) this.denied = false
      this.ctx.emit('dietChanged', null)
    })
  }

  tick(read: () => Promise<DietGuideData>, now = new Date()) {
    return this.run(async () => {
      const hidden = () => this.stopped || this.work()
      if (hidden() || !this.enabled.length) { this.cancel(); return }
      const doc = await read()
      const { day, time, meal } = localSlot(now)
      const due = timedNotices(doc, now).filter(n => this.enabled.includes(n.id))
      for (const [id, version] of this.active) {
        if (!due.some(n => n.id === id && version === day + ':' + n.updatedAt)) this.cancel(id)
      }
      for (const n of due) {
        const token = [day, n.id, checkMeal(n, meal)].join(':')
        if (n.time !== time || this.prefs.sent.includes(token) || hidden()) continue
        const next = { ...this.prefs, sent: [...this.prefs.sent.filter(k => k.startsWith(day + ':')), token] }
        await this.save(JSON.stringify(next))
        this.prefs = next
        if (hidden()) continue
        const latest = await read()
        if (hidden() || !timedNotices(latest, now).some(row => row.id === n.id && row.updatedAt === n.updatedAt)) continue
        const version = day + ':' + n.updatedAt
        this.active.set(n.id, version)
        const valid = () => !hidden() && this.active.get(n.id) === version
        const failed = () => {
          if (!valid()) return
          this.active.delete(n.id)
          this.denied = true
          this.ctx.emit('dietChanged', null)
        }
        try {
          this.ctx.notify({ key: key(n.id), title: 'ToolboxNext', body: '有一条新的提醒，打开应用查看。', onFailed: failed,
            onClick: () => {
              if (!valid()) return
              this.ctx.window.focusPlugin(this.ctx.pluginId)
              this.ctx.emit('navigate', { domain: 'meals' })
            } })
        } catch { failed() }
      }
    })
  }
}
