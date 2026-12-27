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

  const host = await launch(undefined, undefined, {})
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
  await until(() => mainJS('!!document.querySelector("[data-tasks-view=today]")'), 'today page')
  assert(await mainJS('!document.querySelector("[data-home-weekly-exercise],[data-reflection-reminder],[data-reflection-status]")'))
  await assertNoOverflow()

  // Seed two fixed reflection topics & one earlier day in the same week
  const today = dayKey(Date.now())
  const monday = weekMondayOf(today)
  const peerDay = today === monday ? addDays(monday, 1) : monday
  const topic1 = await todoRpc<{ id: string }>('saveReflectionTopic', { name: '今日复盘', prompt: '今天最值得记住的一件事', points: 5 })
  await todoRpc('saveReflectionTopic', { name: '明日一句', prompt: '明天最想做好的一件事', points: 3 })
  await todoRpc('saveDailyCheckin', { dateKey: peerDay, breathSeverity: 0, aerobicMinutes: 60, strengthDone: true, complete: true })

  await mainJS('document.querySelector("[data-domain=more]").click()')
  await until(() => mainJS('!!document.querySelector("[data-domain=reflections]")'), 'reflection tool')
  await mainJS('document.querySelector("[data-domain=reflections]").click()')
  await until(() => mainJS('!!document.querySelector("details:not([open]) > [data-reflection-options]")'), 'optional check-in folded')
  assert(await mainJS('!!document.querySelector("[data-reflection-reminder=off]")'))
  assert(await mainJS('!document.querySelector("[data-snooze-reflection],[data-reflection-total]")'))
  assert.doesNotMatch(await mainJS<string>('document.querySelector("[data-reflections-view]").innerText'), /今日复盘|明日一句|完成今日反思/)
  await mainJS(`(() => {
    const field = document.querySelector('textarea[aria-label="写随记"]')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '今天去了图书馆。')
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  })()`)
  await until(() => mainJS('!!document.querySelector("[data-save-note]:enabled")'), 'save note')
  await mainJS('document.querySelector("[data-save-note]").click()')
  await until(() => mainJS('document.querySelector("[data-journal-entry][data-author=self]")?.innerText.includes("今天去了图书馆。")'), 'free note displayed')
  const journal = (await snapshot()).docs.journals
  assert(journal.entries.some(row => row.dateKey === today && row.topicId === null && row.content === '今天去了图书馆。'))
  assert(!journal.dailyCheckins.some(row => row.dateKey === today), 'a free note does not fill out a check-in')
  await screenshot('reflection-note-dark')
  await mainJS('document.querySelector("[data-reflection-options]").click()')
  await until(() => mainJS('!!document.querySelector("[data-weekly-total]")'), 'reflection weekly total')
  await until(() => mainJS('document.querySelector("[data-weekly-total]").textContent.includes("60") && document.querySelector("[data-weekly-total]").textContent.includes("150")'), 'weekly total shows 60/150 min')
  await screenshot('reflection-weekly-total-dark')

  // Once unfolded, check-in still distinguishes unfilled from 0/false.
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
  await until(() => mainJS('!!document.querySelector("[data-weekly-both-met]")'), 'weekly both met badge')
  const totalNote = await mainJS<string>('document.querySelector("[data-weekly-total-note]").textContent')
  assert(totalNote.includes('已达标') && !totalNote.includes('还差') && !totalNote.includes('-'), totalNote)

  // Topics are optional. One click saves the health data even with zero answers.
  await mainJS('document.querySelector("[data-complete-reflection]").click()')
  await until(() => mainJS('!!document.querySelector("[data-reflection-status=completed]")'), 'check-in completed with no topics answered')
  assert(await mainJS('!document.querySelector("[data-reflection-unanswered-hint],[data-complete-skip-topics]")'))
  const beforeTopic = (await snapshot()).docs.journals
  assert(!beforeTopic.entries.some(row => row.dateKey === today && row.topicId !== null))
  assert(beforeTopic.dailyCheckins.some(c => c.dateKey === today && c.completedAt !== null && c.aerobicMinutes === 90 && c.anaerobicMinutes === 25))
  await screenshot('reflections-optional-topics-dark')

  // Editing a topic after completion must still flush its unblurred text.
  await until(() => mainJS('!!document.querySelector("[data-complete-reflection]:enabled")'), 'edit completed check-in')
  await mainJS(`(() => {
    const field = document.querySelector('[data-reflection-topic=${JSON.stringify(topic1.id)}] textarea');
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '好');
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  })()`)
  await mainJS('document.querySelector("[data-complete-reflection]").click()')
  await until(async () => (await snapshot()).docs.journals.entries.some(e => e.topicId === topic1.id && e.content.includes('好')), 'topic saved')
  await until(() => mainJS('!!document.querySelector("[data-complete-reflection]:enabled")'), 'topic and check-in saved')
  const afterComplete = await snapshot()
  const todayRec = afterComplete.docs.journals.dailyCheckins.find(c => c.dateKey === today)
  const savedTopic1 = afterComplete.docs.journals.entries.find(e => e.dateKey === today && e.topicId === topic1.id && e.deletedAt === null)
  assert(todayRec && todayRec.completedAt !== null && todayRec.breathSeverity === 0 && todayRec.aerobicMinutes === 90 && todayRec.anaerobicMinutes === 25 && todayRec.exerciseItems === '深蹲、篮球' && todayRec.strengthDone === true)
  assert(savedTopic1 && savedTopic1.content.includes('好'), 'unblurred topic answer must be flushed and saved')
  assert.equal(await mainJS(`document.querySelector('[data-reflection-date=${JSON.stringify(today)}]').textContent.includes('1/2')`), false)
  assert.deepEqual(afterComplete.docs.rewards.ledger, [])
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

  // Keep capture within reach at narrow widths, even when many topics exist.
  await mainJS('document.querySelector("[data-thought-tab=ideas]").click()')
  await todoRpc('saveMemo', { content: '这条问题要放到哪个主题？' })
  await mainJS('window.toolboxHost.updateSettings({ theme: "light" })')
  main.setSize(560, 760)
  await until(() => mainJS(`document.querySelector('[aria-label="切换思考主题"]')?.offsetWidth > 0`), 'compact topic picker')
  await painted()
  await assertNoOverflow()
  await screenshot('thought-ideas-narrow')
  await mainJS('document.querySelector("[data-question-id] [data-select-trigger]").click()')
  await until(() => mainJS('!!document.querySelector("[data-select-popover] [role=option]")'), 'topic destinations')
  await mainJS('document.querySelector("[data-select-popover] [role=option]").click()')
  await until(() => mainJS('document.querySelectorAll("[data-thought-idea]").length === 2'), 'question captured in selected topic')
  assert((await snapshot()).docs.todos.memos.some(row => row.archived && row.content === '这条问题要放到哪个主题？'))
  main.setSize(1280, 760)
  await mainJS('window.toolboxHost.updateSettings({ theme: "dark" })')

  // Work mode hides home weekly hint and reflections; sedentary auto-card is removed
  await todoRpc('configure', { tasksFolded: true })
  await until(() => mainJS('!!document.querySelector("[data-mode=work][aria-checked=true]")'), 'work mode')
  await mainJS('document.querySelector("[data-domain=more]").click()')
  await until(() => mainJS('!!document.querySelector("[data-domain=focus]")'), 'focus tool')
  assert(await mainJS('!document.querySelector("[data-domain=reflections],[data-domain=thinking]")'))
  await mainJS('document.querySelector("[data-domain=focus]").click()')
  await until(() => mainJS('!!document.querySelector("[data-focus-view]")'), 'focus view visible in work mode')
  assert.equal(await mainJS('!!document.querySelector("[data-sedentary-card]")'), false)
  assert.equal((await snapshot()).docs.journals.dailyCheckins.length, 0)
  assert.deepEqual((await snapshot()).docs.journals.entries, [])
  await todoRpc('configure', { tasksFolded: false })

  assert.deepEqual(errors, [])
  console.log('Health & Daily Reflection | offscreen weekly progress, breath/exercise checkin, completion, and privacy passed')
  app.quit()
}
