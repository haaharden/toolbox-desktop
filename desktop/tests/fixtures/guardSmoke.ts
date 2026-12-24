import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow, screen } from 'electron'
import { GUARD_PROMPT_SIZE } from '../../apps/host/src/main/focusGuard'
import { GUARD_PASS_MS } from '../../apps/host/src/main/guardLogic'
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
  let guardNow = Date.now()
  const closedTabs: string[] = []
  const minimizedWindows: string[] = []
  const probe: WindowProbe = {
    async getActiveWindow() { return currentWin },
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
    guard: { probe, pollMs: 60, recheckDelayMs: 25, clock: () => guardNow },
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

  // Seed points balance = 100 and a today task to verify the "所有" tab too.
  await todoRpc('adjustPoints', { points: 100, title: '防沉迷测试积分' })
  await todoRpc('saveTodo', { text: '今日待办在所有栏可见' })

  // Verify Todo third tab is renamed to "所有" and includes today's pending todo.
  await until(() => mainJS('!!document.querySelector("[data-task-range=future]")'), 'todo range tabs')
  assert(await mainJS<boolean>('document.querySelector("[data-task-range=future]").textContent.includes("所有")'))
  await mainJS('document.querySelector("[data-task-range=future]").click()')
  await until(() => mainJS('document.body.innerText.includes("今日待办在所有栏可见") && document.body.innerText.includes("今天")'), 'all tab shows today task')

  // Switch to Focus page and enable Global Guard via UI toggle.
  await mainJS('document.querySelector("[data-domain=focus]").click()')
  await until(() => mainJS('!!document.querySelector("[data-global-guard]")'), 'global guard card')
  await mainJS('document.querySelector("[data-guard-toggle]").click()')
  await until(() => mainJS('document.querySelector("[data-guard-status]").textContent.includes("守护中")'), 'guard active status')
  assert.equal((await snapshot()).docs.focus.settings.guardEnabled, true)

  const getPrompt = () => BrowserWindow.getAllWindows().find(w => w !== main && (silent ? !w.webContents.isLoading() : w.isVisible()))
  async function waitPrompt() {
    await until(async () => {
      const w = getPrompt()
      return w && await w.webContents.executeJavaScript('!!document.querySelector("[data-guard-prompt]")')
    }, 'guard prompt rendered')
    const w = getPrompt()!
    if (silent) assertSilent(w)
    return w
  }

  // 1. Trigger X in Chrome -> verify centered clean prompt & 8s cooldown -> continue for 2 minutes.
  currentWin = { hwnd: '1001', processName: 'chrome', title: 'Home / X - Google Chrome', minimized: false }
  let promptWin = await waitPrompt()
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
  assert.equal(await promptJS('document.querySelector("[data-guard-continue]").disabled'), true)
  assert.match(await promptJS<string>('document.querySelector("[data-guard-continue]").textContent'), /等待 \d+ 秒后可继续/)

  // Wait for 8s cooldown to finish, then click continue.
  await until(() => promptJS('!document.querySelector("[data-guard-continue]").disabled'), 'cooldown finished', 11000)
  assert.equal(await promptJS('document.querySelector("[data-guard-continue]").textContent'), '继续看 · 2 分钟后再提醒')
  guardNow = Date.now()
  await promptJS('setTimeout(() => document.querySelector("[data-guard-continue]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'prompt closed after continue')
  await delay(200)
  assert.equal(getPrompt(), undefined, 'must stay closed during 2-minute pass')

  // 2. Switch to bilibili after the shared 2-minute pass -> one recheck, then stop.
  guardNow += GUARD_PASS_MS
  currentWin = { hwnd: '2002', processName: 'msedge', title: '科技视频_哔哩哔哩_bilibili - 个人 - Microsoft\u200b Edge', minimized: false }
  promptWin = await waitPrompt()
  assert.equal(await promptWin.webContents.executeJavaScript('document.querySelector("[data-guard-title]").textContent'), '2 分钟到了，继续看 bilibili？')
  await promptWin.webContents.executeJavaScript('setTimeout(() => document.querySelector("[data-guard-stop]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'prompt closed after stop')
  await until(() => closedTabs.includes('2002') && minimizedWindows.includes('2002'), 'close tab and fallback minimize')

  // 3. Trigger bilibili again -> enter entertainment mode using daily 30-min free quota -> verify Focus page status.
  currentWin = { hwnd: '3003', processName: 'bilibili', title: '哔哩哔哩', minimized: false }
  promptWin = await waitPrompt()
  assert.match(await promptWin.webContents.executeJavaScript('document.querySelector("[data-guard-enter-entertainment]").textContent'), /进入娱乐模式/)
  await promptWin.webContents.executeJavaScript('setTimeout(() => document.querySelector("[data-guard-enter-entertainment]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'prompt closed after entering entertainment mode')
  const afterEnter = await snapshot()
  assert(afterEnter.docs.focus.settings.peaceUntil > Date.now() + 25 * 60_000)
  await until(() => mainJS('document.querySelector("[data-guard-status]").textContent.includes("娱乐模式中")'), 'entertainment status on focus page')

  // 4. Exit entertainment mode back to normal mode -> peaceUntil becomes 0 and guard resumes while quota is kept.
  await mainJS('document.querySelector("[data-guard-end-peace]").click()')
  await until(() => mainJS('document.querySelector("[data-guard-status]").textContent.includes("守护中")'), 'guard resumed after exiting entertainment mode')
  assert.equal((await snapshot()).docs.focus.settings.peaceUntil, 0)

  // 5. Redeem +10 min extra permanent quota from Focus page -> ledger + bank verified.
  await mainJS('document.querySelector("[data-guard-redeem-peace]").click()')
  await until(async () => (await snapshot()).docs.focus.settings.entertainmentBankMs === 10 * 60_000, 'entertainment bank increased after redeem')
  const afterPeace = await snapshot()
  const redeemEntry = afterPeace.docs.rewards.ledger.find(row => row.kind === 'redeem')
  assert(redeemEntry && redeemEntry.pointsDelta === -10 && redeemEntry.title === '安心玩 10 分钟' && redeemEntry.sourceKey?.startsWith('peace-play:') && redeemEntry.ruleId === null && redeemEntry.rewardItemId === null)
  assert.equal(afterPeace.docs.focus.settings.entertainmentBankMs, 10 * 60_000)

  console.log('Focus Guard | clean quota prompt, 8s wait, 2m continue, closeTab+minimize stop, 30m entertainment mode, permanent redeem bank and Todo 所有 tab passed')
  app.quit()
}
