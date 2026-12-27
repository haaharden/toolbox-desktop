import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { PluginManager } from '../../apps/host/src/main/pluginManager'
import type { Snapshot } from '../../plugins/todo/src/model'
import { reconcile } from '../../plugins/todo/src/main/cloud'

export async function writingSmoke(manager: PluginManager, today: string, peerDay: string, topic: string,
  rpc: <T = unknown>(method: string, data?: unknown) => Promise<T>, js: <T = unknown>(script: string) => Promise<T>,
  until: (check: () => unknown | Promise<unknown>, label: string) => Promise<void>, screenshot: (name: string) => Promise<void>) {
  const state = () => rpc<Snapshot>('state')
  const select = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const check = (expr: string) => until(() => js(expr), expr)
  const click = (selector: string) => js(select(selector) + '.click()')
  const reflection = '[data-reflection-topic="' + topic + '"] textarea'
  const other = '[data-reflection-topic]:not([data-reflection-topic="' + topic + '"]) textarea'
  const thought = '[data-thought-detail] textarea[aria-label="思考正文"]'
  const composer = '[data-idea-input]'
  const minutes = '[data-aerobic-input]'
  const input = async (selector: string, text: string, focus = true) => js(`(() => {
    const field = ${select(selector)}
    if (${focus}) field.focus({preventScroll:true})
    const type = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(field, ${JSON.stringify(text)})
    field.dispatchEvent(new Event('input', {bubbles:true, composed:true}))
  })()`)
  const long = '合成连续输入，用来检查写作光标、选区与滚动。\n'.repeat(96)
  const answer = async (id: string, date = today) => (await state()).docs.journals.entries
    .find(row => row.dateKey === date && row.topicId === id && row.deletedAt === null)?.content
  const adapter = manager.adapters().find(row => row.id === 'habits')!
  const initial = await adapter.snapshot() as { journals: Snapshot['docs']['journals'] }
  const completed = initial.journals.dailyCheckins.find(row => row.dateKey === today)!
  const pending = structuredClone(initial)
  pending.journals.dailyCheckins = pending.journals.dailyCheckins.filter(row => row.dateKey !== today)
  await adapter.apply(initial, pending, () => {})
  await check('!!document.querySelector("[data-reflection-status=pending]")')

  // A remote completion may change check-in state while both editors have local unsubmitted changes.
  await js(select(reflection) + '.dispatchEvent(new CompositionEvent("compositionstart", {bubbles:true}))')
  await input(reflection, long)
  await input(minutes, '71', false)
  const before = await adapter.snapshot()
  const exchange = process.env.TOOLBOX_REFLECTION_EXCHANGE
  const wire = exchange ? JSON.parse(readFileSync(join(exchange, 'mobile-reflection.json'), 'utf8')) : undefined
  const remote = wire?.data ?? wire ?? { ...initial, journals: { ...initial.journals, dailyCheckins: [completed] } }
  await adapter.apply(before, reconcile('habits', before, [remote], Date.now()), () => {})
  await check('!!document.querySelector("[data-reflection-status=completed]")')
  await delay(520)
  assert.equal(await js(select(reflection) + '.value'), long)
  assert.equal(await js(select(minutes) + '.value'), '71')
  assert.equal(await js('document.activeElement === ' + select(reflection)), true)
  assert(!(await answer(topic))?.includes('合成连续输入'))
  await js(select(reflection) + '.dispatchEvent(new CompositionEvent("compositionend", {bubbles:true}))')
  await until(async () => (await answer(topic))?.includes(long), 'composition saves after compositionend')
  console.log('Writing | peer completion retained composing text', wire ? 'mobile-reflection.json' : 'synthetic')

  const invoke = manager.invoke.bind(manager)
  let reject = false
  let attempts = 0
  manager.invoke = async (...args) => {
    if (['saveReflectionEntry', 'saveThought'].includes(args[2])) {
      attempts++
      await delay(180)
      if (reject) throw Error('模拟写入失败')
    }
    return invoke(...args)
  }

  const stable = async (name: string, selector: string, read: () => Promise<string | undefined>) => {
    const end = name + '新内容'
    for (const part of ['新', '新内', '新内容']) await input(selector, long + name + part)
    await js(`(() => {
      const field = ${select(selector)}
      field.scrollIntoView({behavior:'instant', block:'center'})
      field.setSelectionRange(134, 141, 'forward')
      field.scrollTop = 118
      window.writingField = field
    })()`)
    const position = () => js<{ focus: boolean; range: number[]; top: number; height: number; scroll: number; workspace: number; feedback: boolean }>(`(() => {
      const field = ${select(selector)}
      const { top, height } = field.getBoundingClientRect()
      return { focus: document.activeElement === field && window.writingField === field,
        range: [field.selectionStart, field.selectionEnd], top, height, scroll: field.scrollTop,
        workspace: field.closest('[data-todo-workspace]').scrollTop,
        feedback: /已保存|编辑中|保存中|自动保存/.test(field.closest('article').innerText) }
    })()`)
    await delay(80)
    const first = await position()
    assert(first.focus && first.scroll > 0 && !first.feedback)
    assert.deepEqual(first.range, [134, 141])
    await until(async () => (await read())?.includes(end), 'saved ' + name)
    await delay(160)
    assert.deepEqual(await position(), first)
    console.log('Writing | stable', name, JSON.stringify(first))
    await screenshot('writing-' + name)
    reject = true
    const count = attempts
    await input(selector, long + name + '重试草稿')
    await check('!!document.querySelector("[data-writing-error] button")')
    await delay(590)
    assert.equal(attempts, count + 1)
    assert.equal(await js(select(selector) + '.value'), long + name + '重试草稿')
    await screenshot('writing-' + name + '-retry')
    reject = false
    await click('[data-writing-error] button')
    await check('!document.querySelector("[data-writing-error]")')
    await until(async () => (await read())?.includes(name + '重试草稿'), 'retry saves ' + name)
    console.log('Writing | one failure, manual retry, persisted', name)
  }
  try {
    await stable('reflection', reflection, () => answer(topic))
    await input(reflection, '切日保留原题')
    await input(other, '切日保留另题')
    const otherId = await js<string>(select(other) + '.closest("article").dataset.reflectionTopic')
    await click('[data-reflection-date="' + peerDay + '"]')
    await check('!!' + select('[data-daily-checkin="' + peerDay + '"]'))
    await input(reflection, '另一天')
    await click('[data-reflection-date="' + today + '"]')
    await check(select(reflection) + '.value === "切日保留原题"')
    await until(async () => (await answer(topic, peerDay))?.includes('另一天') && (await answer(topic))?.includes('切日保留原题')
      && (await answer(otherId))?.includes('切日保留另题'), 'switching date + topic')
    const original = '正文\n\n## 旧的分节\n旧的内容\n\n### 进一步的想法\n保留段落'
    const id = (await rpc<{ id: string }>('saveThought', { title: '示例推演', content: original })).id
    await click('[data-domain=thinking]')
    await check(select('[data-thought-preview] h3') + '?.innerText === "进一步的想法"')
    assert.equal(await js(select('[data-thought-preview] h2') + '.innerText'), '旧的分节')
    assert(await js('!document.querySelector("[data-pending-questions], [data-thought-subtopic], [data-thought-detail] textarea")'))
    const summarize = async (summary: string) => {
      await click('[data-reading-edit]')
      await check('!!' + select('dialog[open] textarea[name=summary]'))
      await input('dialog[open] textarea[name=summary]', summary)
      await input('dialog[open] textarea[name=detail]', '只整理可确认的内容。')
      await input('dialog[open] textarea[name=next]', '何时再看？')
      await click('dialog[open] button[type=submit]')
      await check(select('[data-thought-summary] p') + '?.innerText === ' + JSON.stringify(summary))
      await check('!document.querySelector("dialog[open]")')
    }
    await summarize('先在小范围试一周。')
    await check(select('[data-thought-detail]') + '.innerText.includes("何时再看？")')
    assert(await js(select('[data-reading-sources]') + '.closest("details").open === false'))
    await screenshot('thought-reading')
    await summarize('修订后的结论')
    await click('[data-reading-history]')
    await check('!!' + select('dialog[open] [data-reading-restore]'))
    await click('dialog[open] details:nth-of-type(2) summary')
    await click('dialog[open] [data-reading-restore]')
    await check(select('[data-thought-summary] p') + '?.innerText === "先在小范围试一周。"')
    await check('!document.querySelector("dialog[open]")')
    const restored = (await state()).docs.thoughts.thoughts.find(row => row.id === id)!
    assert.equal(restored.readings?.length, 3)
    assert.equal(restored.readings?.[0]?.restoreOf, restored.readings?.[2]?.id)
    assert.equal(restored.content, original)
    await click('[data-idea-toggle]')
    await check('!!' + select(composer))
    await input(composer, '这是一个新想法')
    await js(select(composer) + '.dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, key:"Enter", ctrlKey:true}))')
    await check(select('[data-thought-idea]') + '?.innerText.includes("这是一个新想法")')
    await check('!' + select(composer))
    await click('[data-idea-toggle]')
    await check(select(composer) + '?.value === ""')
    await click('[data-idea-toggle]')
    const captured = (await state()).docs.thoughts.thoughts.find(row => row.id === id)!
    assert.equal(captured.content, original)
    assert.equal(captured.ideas.length, 1)
    await screenshot('thought-ideas')
    const search = '[aria-label="搜索思考"]'
    await input(search, '没有命中的内容')
    await check('!document.querySelector("[data-thought-detail]")')
    await input(search, '旧的分节')
    await check(select('[data-thought-preview] h2') + '?.offsetWidth > 0')
    await input(search, '新想法')
    await check(select('[data-idea-task=create]') + '?.offsetWidth > 0')
    await click('[data-idea-task=create]')
    await check('!!document.querySelector("[data-idea-task=open]")')
    assert.equal(await js('document.querySelectorAll("[data-idea-task=create]").length'), 0)
    const linked = (await state()).docs.todos.todos.filter(row => row.text === '这是一个新想法')
    assert.equal(linked.length, 1)
    assert.equal(linked[0]!.planTarget, today)
    assert.equal(linked[0]!.hideable, true)
    assert.equal(linked[0]!.reminder, null)
    await click('[data-idea-task=open]')
    await check('document.querySelector("dialog[open] textarea[name=text]")?.value === "这是一个新想法"')
    await click('dialog[open] button[aria-label]')
    await check('!document.querySelector("dialog[open]")')
    await input(search, '')
    await click('[data-thought-edit]')
    await check('!!' + select(thought))
    assert.equal(await js(select(thought) + '.value'), original)
    // A pin may be newer than an offline draft. Refresh the open editor even when updatedAt stays put.
    await rpc('saveThought', { id, title: '置顶推演', pinned: true })
    await check(select('[aria-label="思考标题"]') + '.value === "置顶推演"')
    const todo = manager.adapters().find(row => row.id === 'todo')!
    const pinned = await todo.snapshot() as { thoughts: Snapshot['docs']['thoughts'] }
    const peer = structuredClone(pinned)
    const edited = peer.thoughts.thoughts.find(row => row.id === id)!
    Object.assign(edited, { ...captured, content: '另一端的整理稿', updatedAt: edited.updatedAt - 1 })
    await todo.apply(pinned, reconcile('todo', pinned, [peer], Date.now()), () => {})
    await check(select(thought) + '.value === "另一端的整理稿"')
    await stable('thought', thought, async () => (await state()).docs.thoughts.thoughts.find(row => row.id === id)?.content)
    console.log('Writing | rapid topic/date switching readback passed')
  } finally { manager.invoke = invoke }
}
