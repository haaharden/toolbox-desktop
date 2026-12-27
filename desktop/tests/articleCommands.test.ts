import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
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
      get: vi.fn(async (key: string) => (key === 'mealWebhookUrl' ? webhookUrl : undefined)),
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

  it('lets Dot complete a command and article in one write, preserving withdrawals and existing results', async () => {
    const { ctx } = await profile('https://hook.local/bot')
    const store = new ArticleStore(ctx, join(ctx.dataDir, 'articles'))
    await store.start()
    const run = (args: string[], input?: object) => spawnSync(process.execPath, ['tools/toolbox-ctl.mjs', ...args],
      { windowsHide: true, encoding: 'utf8', env: { ...process.env, TOOLBOX_DATA_DIR: ctx.dataDir }, input: JSON.stringify(input) })
    const counts = () => JSON.parse(run(['precheck-all', '--dot']).stdout)
    const pending = () => JSON.parse(run(['commands', 'pending']).stdout)
    try {
      const cmd = await store.submitCommand({ instruction: '整理为摘要', url: 'https://example.test/a' })
      const before = await store.adapter().snapshot()
      const [job] = pending()
      expect(job.id).toBe(cmd.id)
      expect(counts()).toEqual({ pendingMeals: 0, pendingCommands: 1, pendingFocus: 0 })
      const article = { title: '文章', sourceUrl: cmd.url, contentMarkdown: '合成测试内容' }
      const input = { inputHash: job.inputHash, result: '已整理', article }
      const done = (value: object) => run(['commands', 'done', cmd.id], value)
      expect(done({ ...input, inputHash: 'stale' }).status).not.toBe(0)
      expect(done({ ...input, article: { ...article, contentMarkdown: '![x](file:///unused)' } }).status).not.toBe(0)
      expect(await store.list()).toHaveLength(0)
      ctx.emit.mockClear()
      ctx.cloud.edited.mockClear()
      expect(JSON.parse(done(input).stdout)).toMatchObject({ ok: true, id: cmd.id, duplicate: false })
      expect(await store.list()).toMatchObject([{ ...article, id: 'art_' + job.inputHash.slice(0, 24) }])
      await vi.waitFor(() => expect(ctx.emit).toHaveBeenCalledWith('articlesChanged', null), { timeout: 3000 })
      expect(ctx.cloud.edited).toHaveBeenCalledOnce()
      expect(JSON.parse(done(input).stdout).duplicate).toBe(true)
      expect(run(['commands', 'fail', cmd.id], { inputHash: job.inputHash, result: '过期' }).status).not.toBe(0)
      const after = await store.adapter().snapshot()
      const merged = merge([decode(before), decode(after)])
      expect(merged.articles).toMatchObject([article])
      expect(merged.commands).toMatchObject([{ status: 'done', result: '已整理' }])
      expect(pending()).toEqual([])
      const withdrawn = await store.submitCommand({ instruction: '撤回测试' })
      const [stale] = pending()
      await store.deleteCommand(withdrawn.id)
      expect(run(['commands', 'done', withdrawn.id], { ...input, inputHash: stale.inputHash }).status).not.toBe(0)
      expect(await store.list()).toHaveLength(1)
      const failed = await store.submitCommand({ instruction: '无法阅读' })
      const [last] = pending()
      const settings = join(ctx.dataDir, 'settings.json')
      await writeFile(settings, JSON.stringify({ lifeOnly: true }))
      expect(counts().pendingCommands).toBe(0)
      expect(run(['commands', 'pending']).status).not.toBe(0)
      const fail = () => run(['commands', 'fail', failed.id], { inputHash: last.inputHash, result: '请补充链接' })
      expect(fail().status).not.toBe(0)
      await writeFile(settings, JSON.stringify({ dotEnabled: false }))
      expect(counts().pendingCommands).toBe(0)
      expect(run(['commands', 'pending']).status).not.toBe(0)
      expect(fail().status).not.toBe(0)
      expect(run(['commands', 'list']).status).toBe(0)
      await writeFile(settings, '{}')
      expect(JSON.parse(fail().stdout)).toMatchObject({ status: 'failed', duplicate: false })
      expect(counts().pendingCommands).toBe(0)
      expect(ctx.secrets.get).not.toHaveBeenCalled()
    } finally {
      await store.stop()
    }
  }, 30_000)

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
