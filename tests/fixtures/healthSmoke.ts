import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import { silent } from '../../apps/host/src/main/runMode'
import { addDays, dayKey } from '../../plugins/todo/src/dates'
import { weekMondayOf } from '../../plugins/todo/src/contracts/dailyCheckins'
import type { Snapshot } from '../../plugins/todo/src/model'
import { writingSmoke } from './writingSmoke'
import { assertSilent } from './silentWindows'

async function until(check: () => unknown | Promise<unknown>, label: string, timeoutMs = 8000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await check()) return
    await delay(40)
  }
  assert.fail('Health smoke timed out: ' + label)
}

export async function healthSmoke() {
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  const data = join(import.meta.dirname, 'health-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  mkdirSync(pluginData, { recursive: true })
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ theme: 'dark', accelerator: 'Ctrl+Alt+Shift+F7' }))
  app.setPath('userData', data)
  app.setPath('sessionData', data)

  let fakeNow = Date.now()
  let fakeIdleSec = 0

  const host = await launch(undefined, undefined, {
    healthPrompt: {
      clock: () => fakeNow,
      getSystemIdleTime: () => fakeIdleSec,
      pollMs: 50,
      restMs: 800,
      snoozeMs: 300,
      maxFocusDelayMs: 600,
      sleepGapMs: null,
    },
  })
  assert(host)
  const main = host.win.window
  main.webContents.setBackgroundThrottling(false)
  const errors: string[] = []
  main.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message) })
  const mainJS = <T = unknown>(script: string) => main.webContents.executeJavaScript(script) as Promise<T>
  const painted = () => mainJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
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

  const screenshot = async (filename: string, target: BrowserWindow = main) => {
    const out = process.env.TOOLBOX_SMOKE_SCREENSHOT_DIR
    if (!out) return
    mkdirSync(out, { recursive: true })
    await target.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
    await delay(160)
    const image = await target.webContents.capturePage()
    assert(!image.isEmpty(), filename)
    writeFileSync(join(out, filename + '.png'), image.toPNG())
    console.log('Captured', filename, image.getSize())
  }

  async function assertNoOverflow() {
    const widths = await mainJS<{ name: string; excess: number }[]>(
      `['html', 'main', '[data-desk-todo]', '[data-todo-workspace]']
        .flatMap(name => [...document.querySelectorAll(name)].map(node => ({ name, excess: node.scrollWidth - node.clientWidth })));`,
    )
    assert(widths.every(({ excess }) => excess === 0), JSON.stringify(widths))
  }

  main.setSize(1280, 760)
  // The todo page no longer carries a weekly-exercise card. Progress remains
  // available from the reflection entry point below.
  await until(() => mainJS('!document.querySelector("[data-home-weekly-exercise]")'), 'todo page omits weekly exercise card')
  await assertNoOverflow()

  // Seed two fixed reflection topics & one earlier day in the same week
  const today = dayKey(Date.now())
  const monday = weekMondayOf(today)
  const peerDay = today === monday ? addDays(monday, 1) : monday
  const topic1 = await todoRpc<{ id: string }>('saveReflectionTopic', { name: '今日复盘', prompt: '今天最值得记住的一件事', points: 5 })
  await todoRpc('saveReflectionTopic', { name: '明日一句', prompt: '明天最想做好的一件事', points: 3 })
  await todoRpc('saveDailyCheckin', { dateKey: peerDay, breathSeverity: 0, aerobicMinutes: 60, strengthDone: true, complete: true })

  await mainJS('document.querySelector("[data-domain=reflections]").click()')
  await until(() => mainJS('!!document.querySelector("[data-weekly-total]")'), 'reflection weekly total')
  await until(() => mainJS('document.querySelector("[data-weekly-total]").textContent.includes("60") && document.querySelector("[data-weekly-total]").textContent.includes("150")'), 'weekly total shows 60/150 min')
  await screenshot('reflection-weekly-total-dark')

  // Open Reflections page -> check unfilled vs 0/false, live preview, footer placement, and unanswered-topics guard
  await until(() => mainJS('!!document.querySelector("[data-daily-checkin]")'), 'daily checkin card')
  assert.equal(await mainJS('document.querySelector("[data-breath-status]").dataset.breathStatus'), 'unfilled')
  assert.equal(await mainJS('document.querySelector("[data-aerobic-status]").dataset.aerobicStatus'), 'unfilled')
  assert.equal(await mainJS('document.querySelector("[data-strength-status]").dataset.strengthStatus'), 'unfilled')
  assert.equal(await mainJS('document.querySelector("[data-reflection-status]").dataset.reflectionStatus'), 'pending')

  // Completion footer MUST sit below all fixed reflection topics.
  const layoutOrder = await mainJS<{ footerTop: number; lastTopicBottom: number }>(`(() => {
    const topics = [...document.querySelectorAll('[data-reflection-topic]')];
    const footer = document.querySelector('[data-today-reflection-footer]');
    return {
      lastTopicBottom: topics.at(-1)?.getBoundingClientRect().bottom ?? -1,
      footerTop: footer?.getBoundingClientRect().top ?? -1,
    };
  })()`)
  assert(layoutOrder.lastTopicBottom > 0 && layoutOrder.footerTop >= layoutOrder.lastTopicBottom - 1, JSON.stringify(layoutOrder))

  // Select breath=0 ("无") -> clearly distinct from unfilled
  await mainJS('document.querySelector("[data-breath-level=\\"0\\"]").click()')
  await until(() => mainJS('document.querySelector("[data-breath-status]").dataset.breathStatus === "0"'), 'breath status 0')

  // Set aerobic = 0 first, then +30, +30, +30 -> 90 min -> week total 60 + 90 = 150 (met!)
  await mainJS('document.querySelector("[data-aerobic-zero]").click()')
  await until(() => mainJS('document.querySelector("[data-aerobic-status]").dataset.aerobicStatus === "0"'), 'aerobic 0')
  await mainJS('document.querySelector("[data-aerobic-inc-30]").click()')
  await until(() => mainJS('document.querySelector("[data-aerobic-status]").dataset.aerobicStatus === "30"'), 'aerobic 30')
  await mainJS('document.querySelector("[data-aerobic-inc-30]").click()')
  await until(() => mainJS('document.querySelector("[data-aerobic-status]").dataset.aerobicStatus === "60"'), 'aerobic 60')
  await mainJS('document.querySelector("[data-aerobic-inc-30]").click()')
  await until(() => mainJS('document.querySelector("[data-aerobic-status]").dataset.aerobicStatus === "90"'), 'aerobic 90')

  // Direct numeric anaerobic entry and free-form exercise items stay in the same draft.
  await mainJS(`(() => {
    const field = document.querySelector('[data-anaerobic-input]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '25');
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.blur();
    const items = document.querySelector('[data-exercise-items-input]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(items, '深蹲、篮球');
    items.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    items.blur();
  })()`)
  await until(() => mainJS('document.querySelector("[data-strength-status]").dataset.strengthStatus === "25"'), 'anaerobic 25')
  assert.equal(await mainJS<string>('document.querySelector("[data-exercise-items-input]").value'), '深蹲、篮球')

  // Select strength = true -> week total 2 -> both met!
  await mainJS('document.querySelector("[data-strength-option=\\"true\\"]").click()')
  await until(() => mainJS('!!document.querySelector("[data-weekly-both-met]")'), 'weekly both met badge')
  const totalNote = await mainJS<string>('document.querySelector("[data-weekly-total-note]").textContent')
  assert(totalNote.includes('已达标') && !totalNote.includes('还差') && !totalNote.includes('-'), totalNote)

  // Clicking complete with 0/2 fixed topics answered MUST warn inline, NOT complete today, keep health draft & snooze!
  await mainJS('document.querySelector("[data-complete-reflection]").click()')
  await until(() => mainJS('!!document.querySelector("[data-reflection-unanswered-hint]")'), 'unanswered fixed topics hint')
  assert.equal(await mainJS('document.querySelector("[data-reflection-status]").dataset.reflectionStatus'), 'pending')
  assert.equal(await mainJS('!!document.querySelector("[data-snooze-reflection]")'), true)
  assert.equal(await mainJS('!!document.querySelector("[data-complete-skip-topics]")'), true)
  const draftBeforeTopic = (await snapshot()).docs.journals.dailyCheckins.find(c => c.dateKey === today)
  assert(draftBeforeTopic && draftBeforeTopic.completedAt === null && draftBeforeTopic.breathSeverity === 0 && draftBeforeTopic.aerobicMinutes === 90 && draftBeforeTopic.anaerobicMinutes === 25 && draftBeforeTopic.exerciseItems === '深蹲、篮球' && draftBeforeTopic.strengthDone === true)
  await screenshot('reflections-unanswered-warn-dark')

  // Click "去填写反思题" -> focuses first topic's textarea; type a short answer WITHOUT blurring -> immediately click complete!
  await mainJS('document.querySelector("[data-jump-first-topic]").click()')
  await until(() => mainJS(`document.activeElement?.closest('[data-reflection-topic]')?.dataset.reflectionTopic === ${JSON.stringify(topic1.id)}`), 'focused first reflection topic textarea')
  await mainJS(`(() => {
    const field = document.activeElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '好');
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  })()`)
  await until(() => mainJS('!document.querySelector("[data-reflection-unanswered-hint]")'), 'inline hint clears as soon as topic has text')
  // Intentionally do NOT blur textarea before clicking complete to verify unblurred draft is flushed without data loss.
  await mainJS('document.querySelector("[data-complete-reflection]").click()')
  await until(() => mainJS('document.querySelector("[data-reflection-status]").dataset.reflectionStatus === "completed"'), 'reflection completed after answering 1/2 topics')
  const afterComplete = await snapshot()
  const todayRec = afterComplete.docs.journals.dailyCheckins.find(c => c.dateKey === today)
  const savedTopic1 = afterComplete.docs.journals.entries.find(e => e.dateKey === today && e.topicId === topic1.id && e.deletedAt === null)
  assert(todayRec && todayRec.completedAt !== null && todayRec.breathSeverity === 0 && todayRec.aerobicMinutes === 90 && todayRec.anaerobicMinutes === 25 && todayRec.exerciseItems === '深蹲、篮球' && todayRec.strengthDone === true)
  assert(savedTopic1 && savedTopic1.content.includes('好'), 'unblurred topic answer must be flushed and saved')
  assert.equal(await mainJS(`document.querySelector('[data-reflection-date=${JSON.stringify(today)}]').textContent.includes('1/2')`), true)
  await screenshot('reflections-checkin-dark')

  // Check narrow width + light theme (no horizontal overflow!)
  await mainJS('window.toolboxHost.updateSettings({ theme: "light" })')
  await until(() => mainJS('document.documentElement.dataset.theme === "light"'), 'light theme')
  main.setSize(560, 760)
  await painted()
  await assertNoOverflow()
  await screenshot('reflections-narrow-light')
  main.setSize(1280, 760)
  await mainJS('window.toolboxHost.updateSettings({ theme: "dark" })')
  await until(() => mainJS('document.documentElement.dataset.theme === "dark"'), 'dark theme restored')

  await writingSmoke(host.manager, today, peerDay, topic1.id, todoRpc, mainJS, until, screenshot)

  // Work mode hides home weekly hint and reflections
  await todoRpc('configure', { tasksFolded: true })
  await mainJS('document.querySelector("[data-domain=focus]").click()')
  await until(() => mainJS('!!document.querySelector("[data-sedentary-card]")'), 'sedentary card visible in work mode')
  assert.equal((await snapshot()).docs.journals.dailyCheckins.length, 0)
  await todoRpc('configure', { tasksFolded: false })
  await screenshot('focus-sedentary-dark')

  // Anti-sedentary reminder flow via offscreen HealthPromptWindow
  const getHealthWin = () => BrowserWindow.getAllWindows().find(w => w !== main && (silent ? !w.webContents.isLoading() : w.isVisible()))
  async function waitHealthPrompt(expectedKind: string) {
    await until(async () => {
      const w = getHealthWin()
      return w && await w.webContents.executeJavaScript(`document.querySelector("[data-health-prompt]")?.dataset.healthPrompt === ${JSON.stringify(expectedKind)}`)
    }, 'health prompt ' + expectedKind)
    const w = getHealthWin()!
    if (silent) assertSilent(w)
    return w
  }

  // Advance fake clock by 50 minutes -> triggers sedentary prompt without stealing focus!
  fakeNow += 50 * 60_000
  host.healthPrompt.evaluate()
  let promptWin = await waitHealthPrompt('sedentary')
  assert.equal(promptWin.isFocusable(), false, 'health prompt must not be focusable / steal keyboard focus')
  await screenshot('prompt-sedentary-dark', promptWin)

  // Click "5 分钟后" -> closes prompt, then advances fake clock -> re-opens!
  await promptWin.webContents.executeJavaScript('setTimeout(() => document.querySelector("[data-sedentary-snooze]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'sedentary prompt closed after snooze')
  fakeNow += 400
  host.healthPrompt.evaluate()
  promptWin = await waitHealthPrompt('sedentary')

  // Click "开始休息 3 分钟" -> transitions to live countdown, then finishes to rest_done!
  await promptWin.webContents.executeJavaScript('setTimeout(() => document.querySelector("[data-sedentary-rest]").click(), 0)')
  promptWin = await waitHealthPrompt('sedentary-resting')
  assert.match(await promptWin.webContents.executeJavaScript('document.querySelector("[data-sedentary-countdown]").textContent'), /^\d{2}:\d{2}$/)

  fakeNow += 900
  fakeIdleSec = 180 // simulate user stepped away during rest
  host.healthPrompt.evaluate()
  promptWin = await waitHealthPrompt('sedentary-rest-done')
  assert(await promptWin.webContents.executeJavaScript('document.querySelector("[data-health-title]").textContent.includes("休息完成")'))

  fakeIdleSec = 0
  await promptWin.webContents.executeJavaScript('setTimeout(() => document.querySelector("[data-sedentary-finish-rest]").click(), 0)')
  await until(() => promptWin.isDestroyed(), 'rest done closed and sitting reset')

  // Toggle sedentary off via Focus page UI
  await mainJS('document.querySelector("[data-sedentary-toggle]").click()')
  await until(() => mainJS('document.querySelector("[data-sedentary-status]").textContent.includes("已关闭")'), 'sedentary disabled')
  assert.equal((await snapshot()).settings.sedentary.enabled, false)

  assert.deepEqual(errors, [])
  console.log('Health & Daily Reflection | offscreen weekly progress, breath/exercise checkin, completion, privacy, and non-focus-stealing sedentary prompt passed')
  app.quit()
}
