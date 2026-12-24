import type { PluginHostContext } from '@toolbox/sdk'
import type { WebhookNotifier } from '../core/ports'

export const BOT_WEBHOOK_SECRET_KEY = 'mealWebhookUrl'

export class BotWebhookCoordinator implements WebhookNotifier {
  private readonly sentKeys = new Set<string>()
  private stopped = false

  constructor(
    private readonly ctx: PluginHostContext,
    private readonly post: typeof fetch = fetch,
  ) {}

  stop() {
    this.stopped = true
  }

  async dispatch(event: string, keys: string[], payload: Record<string, unknown>): Promise<void> {
    if (this.stopped || !this.ctx.secrets || keys.length === 0) return
    const url = (await this.ctx.secrets.get(BOT_WEBHOOK_SECRET_KEY).catch(() => undefined))?.trim()
    if (!url) return
    const freshKeys = keys.filter(k => !this.sentKeys.has(`${event}:${k}`))
    if (freshKeys.length === 0) return
    freshKeys.forEach(k => this.sentKeys.add(`${event}:${k}`))
    try {
      const response = await this.post(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, ...payload }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) freshKeys.forEach(k => this.sentKeys.delete(`${event}:${k}`))
    } catch {
      freshKeys.forEach(k => this.sentKeys.delete(`${event}:${k}`))
    }
  }
}
