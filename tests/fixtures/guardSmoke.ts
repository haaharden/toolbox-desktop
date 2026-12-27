import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow, screen } from 'electron'
import { GUARD_PROMPT_SIZE } from '../../apps/host/src/main/focusGuard'
import type { ActiveWindowInfo, WindowProbe } from '../../apps/host/src/main/guardLogic'
import { launch } from '../../apps/host/src/main/host'
import { silent } from '../../apps/host/src/main/runMode'
import type { Snapshot } from '../../plugins/todo/src/model'
import { assertSilent } from './silentWindows'

async function until(check: () => unknown | Promise<unknown>, label: string, timeoutMs = 8000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await check()) return
    await delay(40)
  }
  assert.fail('Guard smoke timed out: ' + label)
}

export async function guardSmoke() {
  const data = join(import.meta.dirname, 'guard-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  mkdirSync(pluginData, { recursive: true })
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ theme: 'dark', accelerator: 'Ctrl+Alt+Shift+F8' }))
  app.setPath('userData', data)
  app.setPath('sessionData', data)

  let currentWin: ActiveWindowInfo | null = null
  let probes = 0
  const closedTabs: string[] = []
  const minimizedWindows: string[] = []
  const probe: WindowProbe = {
    async getActiveWindow() { probes++; return currentWin },
    async inspectWindow(hwnd) { return currentWin?.hwnd === hwnd ? currentWin : null },
    async closeActiveTab(hwnd) {
      closedTabs.push(hwnd)
      return true
    },
    async minimizeWindow(hwnd) {
      minimizedWindows.push(hwnd)
      if (currentWin?.hwnd === hwnd) currentWin = { ...currentWin, minimized: true }
      return true
    },
  }

  const host = await launch(undefined, undefined, {
    guard: { probe, pollMs: 60, recheckDelayMs: 25 },
  })
  assert(host)
  const main = host.win.window
  const mainJS = <T = unknown>(script: string) => main.webContents.executeJavaScript(script) as Promise<T>
  const activeTodo = () => {
    const plugin = host.manager.list().find(item => item.id === 'todo' && item.status === 'active')
    assert(plugin)
    return plugin
  }
  const todoRpc = <T = unknown>(method: string, payload?: unknown) => {
    const plugin = activeTodo()
    return host.manager.invoke(plugin.id, plugin.revision, method, payload) as Promise<T>
  }
  const snapshot = () => todoRpc<Snapshot>('state')

  const click = async (selector: string) => {
    const button = 'document.querySelector(' + JSON.stringify(selector) + ')'
    await until(() => mainJS('!!' + button + ' && !' + button + '.disabled'), 'enabled ' + selector)
    await mainJS(button + '.click()')
  }
  const begin = async () => {
    await click('[data-focus-toggle]')
    await click('[data-focus-minutes="25"]')
    await until(() => mainJS('!!document.querySelector("[data-focus-toggle] [role=timer]")'), 'focus timer')
  }
  const end = async () => {
    await click('[data-focus-toggle]')
    await click('[data-focus-end]')
    await until(() => mainJS('!!document.querySelector("[data-focus-result]")'), 'round ended')
  }
  const assertQuiet = async (label: string) => {
    const before = probes
    await host.guard.pollOnce()
    assert.equal(probes, before, label + ' should not inspect the foreground window')
    assert.equal(host.guard.isPromptOpen, false, label + ' should not interrupt')
  }

  await todoRpc('saveTodo', { text: '今日待办在所有栏可见' })

  // Verify Todo third tab is renamed to "所有" and includes today's pending todo.
  await until(() => mainJS('!!document.querySelector("[data-task-range=future]")'), 'todo range tabs')
  assert(await mainJS<boolean>('document.querySelector("[data-task-range=future]").textContent.includes("所有")'))
  await mainJS('document.querySelector("[data-task-range=future]").click()')
  await until(() => mainJS('document.body.innerText.includes("今日待办在所有栏可见") && document.body.innerText.includes("今天")'), 'all tab shows today task')

  currentWin = { hwnd: '1001', processName: 'chrome', title: 'Home / X - Google Chrome', minimized: false }
  await assertQuiet('ordinary browsing')
  await click('[data-domain=more]')
  await click('[data-domain=focus]')
  await until(() => mainJS('!!document.querySelector("[data-global-guard]")'), 'global guard card')
  assert.equal((await snapshot()).docs.focus.settings.guardEnabled, false)
  await begin()
  await assertQuiet('focus without opt-in')
  await end()
  await click('[data-guard-toggle]')
  await until(() => mainJS('document.querySelector("[data-guard-status]").textContent.includes("仅专注时提醒")'), 'focus-only status')
  assert.equal((await snapshot()).docs.focus.settings.guardEnabled, true)
  await assertQuiet('outside focus even after opt-in')
  assert.equal(probes, 0)

  // Focus can open its HUD at the same time as the guard prompt.
  const getPrompt = () => BrowserWindow.getAllWindows().find(w => w !== main &&
    w.webContents.getURL().endsWith('?mode=guard-prompt') && (silent ? !w.webContents.isLoading() : w.isVisible()))
  async function waitPrompt() {
    await until(async () => {
      const w = getPrompt()
      return w && await w.webContents.executeJavaScript('!!document.querySelector("[data-guard-prompt]")')
    }, 'guard prompt rendered')
    const w = getPrompt()!
    if (silent) assertSilent(w)
    return w
  }

  // Only a deliberately started round and an explicit guard opt-in can interrupt.
  await begin()
  let promptWin = await waitPrompt()
  assert(probes > 0)
  const promptJS = <T = unknown>(script: string) => promptWin.webContents.executeJavaScript(script) as Promise<T>
  assert.equal(await promptJS('typeof window.toolboxHost + "/" + typeof window.require'), 'undefined/undefined')
  assert.equal(await promptJS('document.querySelector("[data-guard-title]").textContent'), '正在浏览 X')
  assert.equal(await promptJS('document.querySelector("[data-guard-open-rewards]")'), null, 'bottom rewards link must be removed')
  assert.equal(await promptJS('document.querySelector("[data-guard-meta]")'), null, 'bottom meta row must be removed')
  const bounds = promptWin.getBounds()
  const area = screen.getPrimaryDisplay().workArea
  assert.equal(bounds.width, Math.min(GUARD_PROMPT_SIZE.width, area.width))
  assert.equal(bounds.height, Math.min(GUARD_PROMPT_SIZE.height, area.height))
  assert(Math.abs(bounds.x - (area.x + Math.round((area.width - bounds.width) / 2))) <= 1)
  assert(Math.abs(bounds.y - (area.y + Math.round((area.height - bounds.height) / 2))) <= 1)
  assert.equal(await promptJS('document.querySelector("[data-guard-continue]").disabled'), false)
  assert.equal(await promptJS('document.querySelector("[data-guard-continue]").textContent'), '本轮不再提醒')
  assert.doesNotMatch(await promptJS<string>('document.body.innerText'), /兑换|娱乐模式|额度|积分|等待/)
  await promptJS('setTimeout(() => document.querySelector("[data-guard-continue]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'prompt closed after continue')
  await assertQuiet('muted current window')
  currentWin = { hwnd: '2002', processName: 'msedge', title: '科技视频_哔哩哔哩_bilibili - 个人 - Microsoft\u200b Edge', minimized: false }
  await assertQuiet('muted round after switching targets')
  await end()
  await assertQuiet('between rounds')

  await begin()
  promptWin = await waitPrompt()
  assert.equal(await promptJS('document.querySelector("[data-guard-title]").textContent'), '正在浏览 bilibili')
  await promptJS('setTimeout(() => document.querySelector("[data-guard-stop]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'prompt closed after stop')
  await until(() => closedTabs.includes('2002') && minimizedWindows.includes('2002'), 'close tab and fallback minimize')

  // Ending a round with an open prompt releases the window, without stopping the app.
  currentWin = { hwnd: '3003', processName: 'bilibili', title: '哔哩哔哩', minimized: false }
  promptWin = await waitPrompt()
  assert.equal(await promptJS('document.querySelector("[data-guard-stop]").textContent'), '最小化应用')
  await end()
  await until(() => promptWin.isDestroyed(), 'prompt closed at end of round')
  await assertQuiet('after focus')
  await click('[data-focus-break]')
  await until(() => mainJS('document.querySelector("[data-focus-toggle]").textContent.includes("休息中")'), 'break started')
  await assertQuiet('break')
  assert.deepEqual(closedTabs, ['2002'])
  assert.deepEqual(minimizedWindows, ['2002'])
  assert.deepEqual((await snapshot()).docs.rewards.ledger, [])
  console.log('Focus Guard | quiet by default, focus-only opt-in, immediate mute, next round, explicit stop and break passed')
  app.quit()
}
