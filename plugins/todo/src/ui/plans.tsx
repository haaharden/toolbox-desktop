import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, ConfirmDialog } from '@toolbox/ui'
import { personalPlans } from '../contracts/visibility'
import { findPlanStep, planLibrary, planShelf, planText, type PlanShelf } from '../domain/planReading'
import { live, planDone, type Plan, type Snapshot } from '../model'
import { Icon } from './icons'
import { MarkdownPreview, ReadingControls, readingSource } from './reading'
import { dividers, localDateTime, muted, type Call, type OpenDrawer, type ViewProps } from './shared'

const labels = { now: '在做', later: '以后', ended: '已结束' }
const others = { now: '其他正在推进的事', later: '其他留待以后的事', ended: '其他已结束的事' }
const empty = { now: '还没有正在推进的规划', later: '暂时没有留待以后的规划', ended: '还没有结束的规划' }
const action = 'inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent p-0 font-[inherit] text-left text-[var(--tb-muted)] hover:text-[var(--ink)]'
const disclosure = 'w-fit cursor-pointer text-[13px] leading-7 text-[var(--tb-muted)] hover:text-[var(--ink)]'
const label = 'm-0 mb-1.5 text-[13px] font-medium text-[var(--tb-muted)]'
const quiet = '!min-h-7 !px-2 !text-[13px]'
type Library = ReturnType<typeof planLibrary>
type Props = ViewProps & { hideFocus?: boolean; selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer }

function Mainline({ focus, call }: { focus: Snapshot['docs']['todos']['stageFocus']; call: Call }) {
  const [draft, setDraft] = useState<string>()
  const saving = useRef(false)
  const save = () => {
    if (draft === undefined || saving.current) return
    if (draft.trim() === focus.text.trim()) { setDraft(undefined); return }
    saving.current = true
    void call('saveFocus', { text: draft.trim() }).then(() => setDraft(undefined), () => {})
      .finally(() => { saving.current = false })
  }
  return <div data-period-focus="now" className="mb-5 text-[13px]">
    {draft === undefined ? <button type="button" className={action + ' group !items-baseline !gap-3'} onClick={() => setDraft(focus.text)}>
      <span className="shrink-0 font-semibold text-[var(--ink)]">本周主线</span>
      <span className="min-w-0 whitespace-pre-wrap text-[14px] leading-6">{focus.text || '写下一件最重要的事'}</span>
      <Icon name="edit" className="size-3 opacity-0 group-hover:opacity-100 group-focus:opacity-100" />
    </button> :
    <form data-focus-form="now" onSubmit={e => { e.preventDefault(); save() }}>
      <textarea data-focus-editor="now" aria-label="编辑本周主线" autoFocus rows={2} value={draft}
        className="box-border block w-full resize-y rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-2 font-[inherit] text-[var(--tb-text)]"
        onChange={e => setDraft(e.currentTarget.value)} onBlur={save} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') { e.preventDefault(); setDraft(undefined) }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save() }
        }} />
    </form>}
  </div>
}

function PlanActions({ item, state, call, openDrawer, onSelect, branches }: {
  item: Plan; state: Snapshot; call: Call; openDrawer: OpenDrawer; onSelect: (id: string) => void; branches: boolean
}) {
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const ended = planShelf(item) === 'ended'
  const moving = planShelf(item) === 'later'
  const next = moving ? 'now' : 'later'
  const run = (method: string, patch: object) => {
    if (pending) return
    onSelect(item.id)
    setPending(true)
    void call(method, { id: item.id, ...patch }).catch(() => {}).finally(() => { setPending(false); setConfirm(false) })
  }
  const move = () => {
    if (item.status === 'idea' || !item.stage && item.weight && !branches) {
      run('savePlan', { status: 'active', stage: next })
    } else {
      const group = personalPlans(state.docs.todos.plans).has(item.id) ? 'personal' : 'company'
      run('movePlan', { group, from: moving ? 'later' : 'now', to: next, keepPath: true })
    }
  }
  return <details data-plan-actions className="min-w-0">
    <summary className={disclosure}>规划操作</summary>
    <div className="flex flex-wrap gap-2 py-2">
      <Button data-plan-edit tone="neutral" className={quiet} onClick={() => openDrawer({ kind: 'plan', id: item.id })}>编辑原文</Button>
      {ended ? <Button className={quiet} data-plan-resume disabled={pending} onClick={() => run('savePlan', { status: 'active' })}>恢复规划</Button> : <>
        <Button className={quiet} data-plan-pin disabled={pending} onClick={() => run('savePlan', { pinned: !item.pinned })}>{item.pinned ? '取消置顶' : '置顶'}</Button>
        {!branches && <Button className={quiet} data-plan-move disabled={pending} onClick={move}>{moving ? '开始推进' : '放到以后'}</Button>}
        <Button className={quiet} data-plan-complete disabled={pending} onClick={() => branches ? setConfirm(true) : run('togglePlan', { done: true })}>标记完成</Button>
        <Button className={quiet} data-plan-archive disabled={pending} onClick={() => run('savePlan', { status: 'archived' })}>归档</Button>
      </>}
    </div>
    <ConfirmDialog open={confirm} title="一并完成下级规划？" description="原有层级中尚未完成的下级规划也会标记完成。关联待办不变。"
      confirmLabel="一并完成" cancelLabel="取消" onClose={() => setConfirm(false)} onConfirm={() => run('togglePlan', { done: true })} />
  </details>
}

function PlanPage({ item, library, state, call, openDrawer, toast, onSelect, query }: Pick<Props, 'state' | 'call' | 'openDrawer' | 'toast' | 'onSelect'> & {
  item: Plan; library: Library; query: string
}) {
  const [sending, setSending] = useState(false)
  const { reading, goal, progress, next } = planText(item)
  const { ancestors, children } = library.related(item.id)
  const shelf = planShelf(item)
  const todos = state.docs.todos.todos
  const step = findPlanStep(todos, item, next, state.today)
  const linkedIds = new Set(item.readings?.[0]?.links ?? [])
  const linked = todos.filter(t => live(t) && (t.planId === item.id || linkedIds.has(t.id)))
  const send = () => {
    if (step) { openDrawer({ kind: 'todo', id: step.id }); return }
    if (sending) return
    setSending(true)
    void call('sendPlan', { id: item.id, next }).then(result => {
      toast?.((result as { reused: boolean }).reused ? '已有这条待办' : '已放到今天')
    }, () => {}).finally(() => setSending(false))
  }
  const related = (items: Plan[], title: string) => items.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
    <span className="text-[var(--tb-subtle)]">{title}</span>
    {items.map(row => <button type="button" key={row.id} data-plan-relative={row.id} className={action + ' !text-[var(--ink)]'}
      onClick={() => onSelect(row.id)}>{row.title}<Icon name="arrowUpRight" className="size-3" /></button>)}
  </div>
  return <article data-plan-id={item.id} data-plan-current data-plan-stage={shelf}
    className="min-w-0 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)] @min-[760px]/workspace:px-10 @min-[760px]/workspace:py-8">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--tb-muted)]">
        {item.pinned && <Icon name="pin" className="text-[var(--ink)]" />}
        {shelf === 'ended' && <span>{planDone(item) ? '已完成' : '已归档'} · </span>}
        {reading ? readingSource(reading) : '更新于'} {(reading?.at || item.updatedAt) ? localDateTime.format(reading?.at || item.updatedAt) : '较早之前'}
      </div>
      {!state.settings.tasksFolded && !state.settings.lifeOnly &&
        <div className="flex items-center gap-1" onClickCapture={event => {
          // A newly synced plan must not replace the article mid-edit.
          if (!query && (event.target as HTMLElement).closest('[data-reading-edit],[data-reading-history]')) onSelect(item.id)
        }}><ReadingControls item={item} kind="plan" call={call} query={query} /></div>}
    </div>
    <h2 data-plan-title title={item.title} className="m-0 font-[family-name:var(--tb-display)] text-[24px] font-semibold leading-[1.4] tracking-[-0.02em] @min-[560px]/workspace:text-[28px]">{item.title}</h2>
    {goal && <section className="mt-5">
      <h3 className={label}>目标</h3>
      {reading ? <p className="m-0 whitespace-pre-wrap text-[18px] font-medium leading-[1.75]">{goal}</p> : <MarkdownPreview content={goal} />}
    </section>}
    {progress && <section className="mt-5">
      <h3 className={label + ' flex items-center gap-2 !text-[var(--ink)]'}><span className="size-1.5 rounded-full bg-current" />最近进展</h3>
      <MarkdownPreview content={progress} />
    </section>}
    {shelf !== 'ended' && <section data-plan-step className="mt-6 flex min-w-0 flex-wrap items-center justify-between gap-4 border-0 border-t border-solid border-[var(--tb-border)] pt-5">
      {next !== item.title.trim() ? <div className="min-w-[min(100%,220px)] flex-1">
        <h3 className={label}>下一步</h3>
        <p className="m-0 whitespace-pre-wrap text-[16px] font-medium leading-[1.7]">{next}</p>
      </div> : <span className={muted}>{step ? (step.done ? '今天已完成' : '已有对应待办') : '下一步'}</span>}
      <button type="button" data-plan-send disabled={sending} onClick={send}
        className="inline-flex cursor-pointer items-center gap-2 rounded-[9px] border-0 bg-[var(--ink)] px-4 py-2.5 font-[inherit] text-[13.5px] font-semibold text-[light-dark(white,#112b27)] transition-opacity hover:opacity-85 disabled:opacity-50">
        <Icon name={step ? 'arrowUpRight' : 'plus'} />{step ? '查看待办' : sending ? '添加中…' : '放到今天'}
      </button>
    </section>}
    <div className="mt-5 grid min-w-0 grid-cols-1 gap-1">
      {reading && !!item.note.trim() && <details data-plan-original>
        <summary className={disclosure}>查看原文</summary><MarkdownPreview content={item.note} />
      </details>}
      {!!item.milestones.length && <details>
        <summary className={disclosure}>里程碑 · {item.milestones.length}</summary>
        {item.milestones.map(m => <p key={m.id} className="my-2 text-[14px]">{m.done ? '✓ ' : '○ '}{m.title}</p>)}
      </details>}
      {!!linked.length && <details data-plan-links>
        <summary className={disclosure}>关联待办 · {linked.length}</summary>
        <div className="grid justify-items-start gap-2 py-2 text-[14px]">
          {linked.map(row => <button key={row.id} type="button" className={action} onClick={() => openDrawer({ kind: 'todo', id: row.id })}>
            <Icon name={row.done ? 'check' : 'arrowUpRight'} />{row.text}
          </button>)}
        </div>
      </details>}
      {(ancestors.length > 0 || children.length > 0) && <details data-plan-relatives>
        <summary className={disclosure}>原有层级</summary>
        {related(ancestors, '上级')}{related(children, '下级')}
      </details>}
      <PlanActions {...{ item, state, call, openDrawer, onSelect }} branches={!!children.length} />
    </div>
  </article>
}

export function Plans({ state, call, open, toast, openDrawer, hideFocus, selected, onSelect }: Props) {
  const library = useMemo(() => planLibrary(state.docs.todos.plans), [state.docs.todos.plans])
  const [tab, setTab] = useState<PlanShelf>('now')
  const [search, setSearch] = useState<string>()
  const top = useRef<HTMLDivElement>(null)
  const query = search?.trim().toLowerCase() ?? ''
  const pick = library.byId.get(selected)
  const shelf = pick ? planShelf(pick) : tab
  const filtered = query ? [...library.byId.values()].filter(item =>
    [item.title, item.note, ...item.milestones.map(m => m.title), ...(item.readings ?? []).flatMap(row => [row.summary, row.detail, row.next])]
      .some(value => value.toLowerCase().includes(query))) : library.main.filter(item => planShelf(item) === shelf)
  const current = pick ?? filtered[0]
  const rest = filtered.filter(item => item.id !== current?.id)
  const focus = state.docs.todos.stageFocus
  const select = (id: string) => { setSearch(undefined); onSelect(id) }
  useLayoutEffect(() => {
    if (selected) top.current?.closest('[data-todo-workspace]')?.scrollTo({ top: 0, behavior: 'instant' })
  }, [selected])
  return <div ref={top} data-plans-view data-plan-period={shelf}
    className="mx-auto min-w-0 max-w-[800px] pb-12 text-[var(--tb-text)] [--ink:light-dark(#226c65,#87d3bb)] [overflow-wrap:anywhere]">
    <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 className="mr-auto my-0 font-[family-name:var(--tb-display)] text-[23px] font-semibold">规划</h1>
      <div role="group" aria-label="规划状态" className="flex gap-1 rounded-[10px] bg-[var(--tb-surface-2)] p-1">
        {(['now', 'later', 'ended'] as const).map(key => <button type="button" key={key} data-plan-tab={key}
          aria-pressed={!query && shelf === key} onClick={() => { setTab(key); select('') }}
          className="cursor-pointer rounded-[7px] border-0 bg-transparent px-2.5 py-1.5 font-[inherit] text-[13px] text-[var(--tb-muted)] hover:text-[var(--ink)] aria-pressed:bg-[var(--tb-surface)] aria-pressed:font-semibold aria-pressed:text-[var(--ink)] aria-pressed:shadow-[var(--tb-shadow-xs)]">
          {labels[key]}
        </button>)}
      </div>
      <div className="flex items-center gap-1">
        <Button aria-label="搜索规划" data-plan-search tone="quiet" className={quiet} onClick={() => setSearch(search === undefined ? '' : undefined)}>
          <Icon name={search === undefined ? 'search' : 'close'} />
        </Button>
        <Button data-plan-add className={quiet} onClick={() => { setSearch(undefined); open({ type: 'plan', date: shelf === 'later' ? 'later' : 'now' }) }}>
          <Icon name="plus" />新建
        </Button>
      </div>
    </header>
    {search !== undefined && <input autoFocus type="search" aria-label="搜索所有规划" placeholder="搜索标题、原文或历史记录" value={search}
      onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); setSearch(undefined) } }}
      onChange={e => { setTab(shelf); onSelect(''); setSearch(e.currentTarget.value) }}
      className="mb-5 box-border h-9 w-full rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 font-[inherit] text-[14px] text-[var(--tb-text)]" />}
    {!hideFocus && !query && shelf === 'now' && <Mainline {...{ focus, call }} />}
    {!hideFocus && !query && shelf === 'later' && !!focus.guardrails.length &&
      <details className="mb-4" data-period-focus="future">
        <summary className={disclosure}>之前的规划笔记</summary>
        {focus.guardrails.map((text, i) => <p key={i} className="my-2 whitespace-pre-wrap text-[14px] leading-6">{text.replace(/^(later|next):/, '')}</p>)}
      </details>}
    {current ? <PlanPage key={current.id} item={current} {...{ library, state, call, openDrawer, toast, query }} onSelect={select} /> :
      <div className="py-16 text-center">
        <p className="m-0 text-[17px] font-medium">{query ? '没有找到匹配的规划' : empty[shelf]}</p>
        {!query && shelf !== 'ended' && <p className="mt-2 text-[14px] text-[var(--tb-muted)]">先写下一个目标，之后可以让 Dot 整理进展。</p>}
      </div>}
    {rest.length > 0 && <section className="mt-7 px-1">
      <h2 className={label}>{query ? '其他匹配的规划' : others[shelf]} · {rest.length}</h2>
      <div className={dividers}>
        {rest.map(row => {
          const { goal, next } = planText(row)
          const preview = next !== row.title.trim() ? next : goal
          return <button type="button" key={row.id} data-plan-id={row.id} data-plan-stage={planShelf(row)}
            onClick={() => select(row.id)} className={action + ' group w-full !gap-3 rounded-none py-3.5'}>
            <span className="min-w-0 flex-1">
              <span data-plan-title title={row.title} className="block text-[15.5px] font-medium leading-[1.6] text-[var(--tb-text)] group-hover:text-[var(--ink)]">
                {row.pinned && <Icon name="pin" className="mr-1.5 inline size-3.5 text-[var(--ink)]" />}{row.title}
              </span>
              {preview && <span className="mt-1 block truncate text-[13px]">{preview}</span>}
            </span>
            {query && <span className="text-[12px]">{labels[planShelf(row)]}</span>}
            <Icon name="chevron" className="size-4" />
          </button>
        })}
      </div>
    </section>}
  </div>
}
