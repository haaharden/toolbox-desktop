import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import todo from '../plugins/todo/src/main'
import { ArticleStore } from '../plugins/todo/src/articles/main'
import { data, decode, merge } from '../plugins/todo/src/articles/main/model'
import type { BotCommand } from '../plugins/todo/src/articles/shared'
import { scratch } from './support'

async function profile(webhookUrl?: string) {
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir: await scratch(), actions: new PluginActionBus(),
    emit: vi.fn(), notify: vi.fn(), registerHotkey: () => true, unregisterHotkeys: vi.fn(),
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    secrets: {
      get: async (key: string) => (key === 'mealWebhookUrl' ? webhookUrl : undefined),
      set: async () => {},
      delete: async () => {},
    },
    cloud: {
      active: () => true, owns: () => true,
      edited: vi.fn(), open: vi.fn(), sync: async () => {},
    },
  } satisfies PluginHostContext
  const invoke = (method: string, value?: unknown) => todo.rpc![method]!(value, ctx)
  return { ctx, invoke }
}

describe('article bot commands', () => {
  it('supports submit, list, delete via RPC and preserves commands alongside articles', async () => {
    const { ctx, invoke } = await profile()
    try {
      await todo.onActivate(ctx)
      const cmd1 = await invoke('submitBotCommand', {
        instruction: '收录这篇文章并翻译成中文',
        url: 'https://x.com/thedankoe/status/2010751592346030461',
      }) as BotCommand
      expect(cmd1.status).toBe('pending')
      expect(cmd1.url).toBe('https://x.com/thedankoe/status/2010751592346030461')

      // URL-only submission auto-fills default instruction
      const cmd2 = await invoke('submitBotCommand', {
        instruction: '',
        url: 'https://example.com/essay',
      }) as BotCommand
      expect(cmd2.instruction.length).toBeGreaterThan(0)

      // Saving an article must preserve existing commands
      await invoke('saveArticle', { title: 'Test', contentMarkdown: 'Body text' })
      const listed = await invoke('listBotCommands') as BotCommand[]
      expect(listed).toHaveLength(2)

      await invoke('deleteBotCommand', cmd1.id)
      const after = await invoke('listBotCommands') as BotCommand[]
      expect(after).toHaveLength(1)
      expect(after[0]!.id).toBe(cmd2.id)
    } finally {
      await todo.onDeactivate!()
    }
  })

  it('triggers webhook immediately when pending commands arrive via submit or cloud apply', async () => {
    const { ctx } = await profile('https://hook.local/bot')
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }))
    const store = new ArticleStore(ctx, ctx.dataDir, fetchMock as unknown as typeof fetch)
    await store.start()
    try {
      const cmd = await store.submitCommand({ instruction: '帮我整理待办', url: '' })
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(calledUrl).toBe('https://hook.local/bot')
      const body = JSON.parse(String(init.body))
      expect(body.event).toBe('bot_commands_pending')
      expect(body.commandIds).toEqual([cmd.id])
    } finally {
      await store.stop()
    }
  })

  it('merges commands deterministically via LWW and handles legacy snapshots without commands', () => {
    const legacy = decode({ version: 1, articles: [] })
    expect(legacy.commands).toEqual([])

    const a = data([], [{
      id: 'cmd_1', instruction: '整理文章', url: 'https://a.com', status: 'pending', result: '',
      createdAt: 100, updatedAt: 100, completedAt: null, deletedAt: null,
    }])
    const b = data([], [{
      id: 'cmd_1', instruction: '整理文章', url: 'https://a.com', status: 'done', result: '已收录',
      createdAt: 100, updatedAt: 200, completedAt: 200, deletedAt: null,
    }])
    const merged = merge([decode(a), decode(b)])
    expect(merged.commands).toHaveLength(1)
    expect(merged.commands[0]!.status).toBe('done')
    expect(merged.commands[0]!.result).toBe('已收录')
  })

  it('persists and merges article reading progress while remaining compatible with legacy snapshots', async () => {
    const legacy = decode({
      version: 1,
      articles: [{
        id: 'art_old', title: 'Old', source: '', sourceUrl: '', contentMarkdown: 'Hi',
        assets: [], readingMinutes: 1, read: false, createdAt: 10, updatedAt: 10, deletedAt: null,
      }],
    })
    expect(legacy.articles[0]!.readProgress).toBe(0)

    const { ctx, invoke } = await profile()
    try {
      await todo.onActivate(ctx)
      const created = await invoke('saveArticle', { title: 'Long Essay', contentMarkdown: 'Body text' }) as { id: string }
      await invoke('setArticleProgress', { id: created.id, progress: 0.4567 })
      const listed = await invoke('listArticles') as Array<{ id: string; readProgress: number }>
      expect(listed[0]!.readProgress).toBe(0.4567)
    } finally {
      await todo.onDeactivate!()
    }
  })
})
