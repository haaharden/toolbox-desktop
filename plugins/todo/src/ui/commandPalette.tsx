import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { live } from '../model'
import type { Snapshot } from '../model'
import { Icon } from './icons'
import type { IconName } from './icons'
import { quietControl, signedPoints } from './shared'
import { taskDay } from './tasks'

export type PaletteItem = {
  id: string
  group: string
  title: string
  subtitle?: string
  icon: IconName
  badge?: string
  run: () => void
}

const pages = [
  ['tasks', '待办'], ['plans', '规划'], ['reflections', '反思'], ['thinking', '思考'], ['points', '积分'],
] as const
const commands = '快捷操作'

type PaletteProps = {
  open: boolean
  state: Snapshot
  onClose: () => void
  actions: {
    newTodo: () => void
    newPlan: () => void
    newThought: () => void
    newTopic: () => void
    openSettings: () => void
    navigate: (page: typeof pages[number][0]) => void
    startFocus: () => void
    openVault: () => void
    syncCloud: () => void
    openTodo: (id: string) => void
    openPlan: (id: string) => void
    openThought: (id: string) => void
  }
}

function collectItems(state: Snapshot, actions: PaletteProps['actions']): PaletteItem[] {
  const { githubSyncEnabled, githubSyncRepo } = state.settings
  const items: PaletteItem[] = [
    { id: 'act:new-todo', group: commands, title: '新建待办', subtitle: '打开添加待办输入框', icon: 'plus', run: actions.newTodo },
    { id: 'act:focus', group: commands, title: '开始专注', subtitle: '启动独立计时器', icon: 'play', run: actions.startFocus },
    ...pages.map(([page, title]): PaletteItem => ({ id: `nav:${page}`, group: commands, title: `切换到：${title}`, icon: page, run: () => actions.navigate(page) })),
    { id: 'act:new-plan', group: commands, title: '新建规划', icon: 'plans', run: actions.newPlan },
    { id: 'act:new-thought', group: commands, title: '新建思考', icon: 'thinking', run: actions.newThought },
    { id: 'act:new-topic', group: commands, title: '新建反思主题', icon: 'reflections', run: actions.newTopic },
    { id: 'act:settings', group: commands, title: '打开待办设置', icon: 'settings', run: actions.openSettings },
    { id: 'act:vault', group: commands, title: '打开明文目录', subtitle: state.vault.path, icon: 'folder', run: actions.openVault },
    { id: 'act:sync', group: commands, title: '同步云端', subtitle: githubSyncEnabled ? githubSyncRepo : '打开设置，启用 GitHub 同步', icon: 'sync', run: githubSyncEnabled ? actions.syncCloud : actions.openSettings },
  ]
  const rows = state.docs.todos.todos.filter(row => live(row) && !row.done)
  for (const row of rows) {
    items.push({ id: 'todo:' + row.id, group: '待办', title: row.text.split('\n')[0] ?? row.text,
      subtitle: taskDay(row) ?? undefined, icon: 'tasks', badge: row.rewardPoints ? signedPoints(row.rewardPoints) : undefined,
      run: () => actions.openTodo(row.id) })
  }
  for (const row of state.docs.todos.plans.filter(row => live(row) && row.status !== 'archived')) {
    items.push({ id: 'plan:' + row.id, group: '规划', title: row.title, subtitle: row.note.split('\n')[0] || undefined,
      icon: 'plans', run: () => actions.openPlan(row.id) })
  }
  for (const row of state.docs.thoughts.thoughts.filter(live)) {
    items.push({ id: 'thought:' + row.id, group: '思考', title: row.title, subtitle: row.content.slice(0, 60).replace(/\s+/g, ' ') || undefined,
      icon: 'thinking', run: () => actions.openThought(row.id) })
  }
  return items
}

const normalize = (value: string) => value.trim().normalize('NFKC').toLowerCase()

function matchRank(item: PaletteItem, query: string, tokens: string[]) {
  const title = normalize(item.title)
  if (title === query) return 0
  if (title.startsWith(query)) return 1
  if (tokens.every(token => title.includes(token))) return 2
  const haystack = normalize(`${item.title} ${item.subtitle ?? ''} ${item.group} ${item.badge ?? ''}`)
  return tokens.every(token => haystack.includes(token)) ? 3 : -1
}

export function CommandPalette({ open, ...props }: PaletteProps) {
  return open ? <PaletteDialog {...props} /> : null
}

function PaletteDialog({ state, onClose, actions }: Omit<PaletteProps, 'open'>) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef(document.activeElement)
  const listId = useId()
  const optionId = (index: number) => `${listId}-option-${index}`

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  function dismiss() {
    onClose()
    if (previousFocus.current instanceof HTMLElement && previousFocus.current.isConnected) {
      previousFocus.current.focus({ preventScroll: true })
    }
  }

  const allItems = useMemo(() => collectItems(state, actions), [state, actions])
  const filtered = useMemo(() => {
    const q = normalize(query)
    if (!q) return [...allItems.filter(item => item.group === commands), ...allItems.filter(item => item.group !== commands).slice(0, 6)]
    const tokens = q.split(/\s+/)
    return allItems.map(item => ({ item, rank: matchRank(item, q, tokens) }))
      .filter(({ rank }) => rank >= 0).sort((a, b) => a.rank - b.rank).slice(0, 20).map(({ item }) => item)
  }, [allItems, query])
  const currentIndex = Math.min(activeIndex, filtered.length - 1)
  const groups: { name: string; start: number; items: PaletteItem[] }[] = []
  filtered.forEach((item, index) => {
    const last = groups.at(-1)
    if (last?.name === item.group) last.items.push(item)
    else groups.push({ name: item.group, start: index, items: [item] })
  })

  function selectByKey(index: number) {
    if (!filtered.length) return
    const next = (index + filtered.length) % filtered.length
    setActiveIndex(next)
    inputRef.current?.focus({ preventScroll: true })
    resultsRef.current?.querySelectorAll('[data-palette-item]')[next]?.scrollIntoView({ block: 'nearest' })
  }

  function choose(item: PaletteItem | undefined) {
    if (!item) return
    dismiss()
    item.run()
  }

  return <div data-command-palette role="dialog" aria-modal="true" aria-label="全局命令与搜索"
    onClick={e => { if (e.target === e.currentTarget) dismiss() }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        e.stopPropagation()
        dismiss()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const closeNext = e.target === inputRef.current || (e.target !== closeRef.current && e.shiftKey)
        if (closeNext) closeRef.current?.focus()
        else inputRef.current?.focus()
      } else if (!e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        selectByKey(e.key === 'Home' ? 0 : e.key === 'End' ? filtered.length - 1 : currentIndex + (e.key === 'ArrowDown' ? 1 : -1))
      } else if (e.key === 'Enter' && e.target === inputRef.current) {
        e.preventDefault()
        choose(filtered[currentIndex])
      }
    }}
    className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--tb-overlay)] px-4 pt-[min(14vh,96px)] backdrop-blur-[3px]">
    <div className="flex max-h-[min(72vh,540px)] w-[min(38rem,100%)] flex-col overflow-hidden rounded-[var(--tb-radius-lg)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-elevated)] shadow-[var(--tb-shadow-lg)]">
      <div className="flex min-w-0 items-center gap-3 border-0 border-b border-solid border-[var(--tb-border)] px-4 py-3">
        <Icon name="search" className="size-4 text-[var(--tb-warm)]" />
        <input ref={inputRef} type="text" role="combobox" aria-label="搜索待办、规划、思考或命令" aria-autocomplete="list" aria-expanded="true"
          aria-controls={listId} aria-activedescendant={currentIndex >= 0 ? optionId(currentIndex) : undefined} value={query}
          onChange={e => { setQuery(e.target.value); setActiveIndex(0); if (resultsRef.current) resultsRef.current.scrollTop = 0 }}
          placeholder="搜索待办、规划、思考或快捷命令…"
          className="min-w-0 flex-1 rounded-[6px] border-0 bg-transparent p-0.5 font-[inherit] text-[15px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] focus:outline-none" />
        <button type="button" ref={closeRef} onClick={dismiss} aria-label="关闭命令搜索" title="关闭命令搜索 (Esc)"
          className={quietControl + ' rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] !px-2 !py-0.5 font-[family-name:var(--tb-mono)] !text-[11px]'}>
          <kbd className="font-[inherit]">Esc</kbd>
        </button>
      </div>
      {filtered.length === 0 && <p role="status" className="m-0 px-4 py-8 text-center text-[13.5px] text-[var(--tb-muted)]">没有匹配的结果</p>}
      <div id={listId} ref={resultsRef} aria-label="搜索结果" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" role="listbox">
        {groups.map(({ name, start, items }) => <div key={start} role="group" aria-labelledby={`${listId}-group-${start}`} className="mb-1.5 last:mb-0">
          <div id={`${listId}-group-${start}`} className="px-2.5 pt-2 pb-1 text-[11.5px] font-semibold text-[var(--tb-subtle)]">{name}</div>
          {items.map((item, offset) => {
            const index = start + offset
            const active = index === currentIndex
            return <button key={item.id} id={optionId(index)} type="button" tabIndex={-1} role="option" aria-selected={active} data-palette-item={item.id}
              onMouseMove={() => setActiveIndex(index)} onFocus={() => setActiveIndex(index)} onClick={() => choose(item)}
              className={'flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-[9px] border-0 px-3 py-2 text-left font-[inherit] text-[var(--tb-text)] transition-colors duration-100 ' + (active ? 'bg-[var(--tb-nav-active)]' : 'bg-transparent')}>
              <span className={'grid size-7 shrink-0 place-items-center rounded-[7px] ' + (active ? 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]' : 'bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
                <Icon name={item.icon} className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-medium">{item.title}</div>
                {item.subtitle && <div className="truncate text-[12px] text-[var(--tb-muted)]">{item.subtitle}</div>}
              </div>
              {item.badge && <span className="shrink-0 rounded-full border border-solid border-[var(--tb-gold-border)] bg-[var(--tb-gold-surface)] px-2 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-gold)]">{item.badge}</span>}
            </button>
          })}
        </div>)}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-4 py-2 text-[11.5px] text-[var(--tb-subtle)]">
        <span>↑↓ 选择 · Enter 打开 · Esc 关闭</span>
        <span className="tabular-nums">{filtered.length} 项</span>
      </footer>
    </div>
  </div>
}
