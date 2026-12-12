import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, DatePicker, EmptyState } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import { mealLabels, type Meal } from '../shared'
import { MealDialog, type Entry } from './dialog'
import { dateLabel, journal, localDay, mealTime } from './format'
import { Thumbnail } from './photo'

const daysPerPage = 5
const filterButton = 'cursor-pointer rounded-[7px] border-0 bg-transparent px-2.5 py-1 font-[inherit] text-[12.5px] leading-5 text-[var(--tb-muted)] transition-colors hover:text-[var(--tb-text)] aria-pressed:bg-[var(--tb-surface)] aria-pressed:font-semibold aria-pressed:text-[var(--tb-text)] aria-pressed:shadow-[var(--tb-shadow-xs)]'

function DayHeading({ day, today, count }: { day: string; today: string; count: number }) {
  const { label, weekday, prefix } = dateLabel(day, today)
  return <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-0.5">
    <h2 className="m-0 flex items-baseline gap-1.5 font-[family-name:var(--tb-display)] text-[15px] font-semibold tracking-[-0.01em] @min-[680px]/workspace:text-[16px]">
      {prefix && <span className={'text-[13px] ' + (day === today ? 'text-[var(--tb-warm)]' : 'font-medium text-[var(--tb-muted)]')}>{prefix}</span>}
      <time dateTime={day}>{label}</time>
    </h2>
    <span className="text-[12.5px] text-[var(--tb-muted)]">{weekday} · {count} 餐</span>
    <span aria-hidden="true" className="ml-1 h-px min-w-4 flex-1 bg-[var(--tb-border)]" />
  </header>
}

function MealTile({ meal, invoke, open }: Pick<PluginUIProps, 'invoke'> & { meal: Meal; open: () => void }) {
  const { note, analysis } = meal
  const summary = analysis && (analysis.summary || analysis.foods.join('、') || analysis.detailMarkdown || analysis.siboNotes)
  return <button data-meal={meal.id} type="button" onClick={open}
    className="@container/tile flex min-h-[100px] min-w-0 cursor-pointer items-center gap-2.5 rounded-[13px] border-0 bg-[var(--tb-surface)] p-2.5 text-left font-[inherit] text-[var(--tb-text)] shadow-[inset_0_0_0_1px_var(--tb-border)] transition-[background-color,box-shadow] hover:bg-[var(--tb-surface-elevated)] hover:shadow-[inset_0_0_0_1px_var(--tb-warm-border)] focus-visible:outline-2 focus-visible:outline-[var(--tb-warm)]">
    <Thumbnail hash={meal.hash} invoke={invoke} />
    <span className="grid min-w-0 flex-1 gap-1">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <strong className="text-[14px] font-semibold leading-5">{mealLabels[meal.mealType]}</strong>
        <time className="text-[12px] text-[var(--tb-muted)] tabular-nums">{mealTime(meal)}</time>
      </span>
      {(note || summary) && <span title={note || summary || undefined} className="line-clamp-2 text-[12.5px] leading-[18px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{note || summary}</span>}
      {analysis && <span className={'flex min-w-0 items-center gap-1 text-[11.5px] ' +
        (analysis.confirmed ? 'text-[var(--tb-success)]' : 'text-[var(--tb-warm)]')}>
        <Icon name={analysis.confirmed ? 'check' : 'spark'} className="size-3" />
        <span className="truncate" title={summary || undefined}>{analysis.confirmed ? '已确认' : '有分析'}{note && summary && summary !== note ? ' · ' + summary : ''}</span>
      </span>}
    </span>
  </button>
}

export function Meals({ invoke, onEvent }: Pick<PluginUIProps, 'invoke' | 'onEvent'>) {
  const [items, setItems] = useState<Meal[]>()
  const [error, setError] = useState('')
  const [day, setDay] = useState('')
  const [page, setPage] = useState(0)
  const [entry, setEntry] = useState<Entry>()
  const [revision, refresh] = useState(0)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => onEvent('mealsChanged', () => refresh(n => n + 1)), [onEvent])
  useEffect(() => {
    let live = true
    void invoke('listMeals').then(data => {
      if (!live) return
      const next = data as Meal[]
      setItems(next)
      setError('')
      // Live details follow sync. Keep the edit/delete revision frozen so conflicts preserve drafts.
      setEntry(current => {
        if (current?.mode !== 'view') return current
        const meal = next.find(row => row.id === current.meal?.id)
        return meal && { ...current, meal }
      })
    }, err => { if (live) setError(errorText(err)) })
    return () => { live = false }
  }, [invoke, revision])

  const today = localDay(new Date())
  const days = useMemo(() => journal(items ?? [], day), [items, day])
  const pages = Math.ceil(days.length / daysPerPage)
  const current = Math.min(page, Math.max(0, pages - 1))
  const visible = days.slice(current * daysPerPage, (current + 1) * daysPerPage)
  // Align each day's meals to the same columns, retaining compact widths even on a single-meal day.
  const columns = Math.min(5, Math.max(3, ...visible.map(group => group.meals.length)))
  const tileWidth = 'max(184px, calc((100% - ' + (columns - 1) * 12 + 'px) / ' + columns + '))'
  function changePage(next: number) {
    setPage(next)
    top.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  function filter(date: string) { setDay(date); changePage(0) }
  return <div data-meals-view ref={top} className="mx-auto w-full min-w-0 max-w-[1100px] text-[var(--tb-text)]">
    <header className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-x-3 gap-y-2.5 bg-[var(--tb-bg)] pt-1 pb-3">
      <h1 className="m-0 mr-auto font-[family-name:var(--tb-display)] text-[19px] font-semibold tracking-[-0.015em]">饮食记录</h1>
      <div className="order-last flex max-w-full basis-full flex-wrap items-center gap-2 min-[600px]:order-none min-[600px]:basis-auto">
        <div role="group" aria-label="日期范围" className="flex gap-0.5 rounded-[9px] bg-[var(--tb-surface-2)] p-0.5">
          <button type="button" data-meal-all className={filterButton} aria-pressed={!day} onClick={() => filter('')}>全部</button>
          <button type="button" data-meal-today className={filterButton} aria-pressed={day === today} onClick={() => filter(localDay(new Date()))}>今天</button>
        </div>
        <DatePicker compact clearable aria-label="按日期筛选" value={day} onChange={filter}
          placeholder="选择日期" className="w-[126px] !bg-[var(--tb-surface)]" />
      </div>
      <Button tone="warm" data-add-meal onClick={() => setEntry({ day, mode: 'edit' })}><Icon name="plus" />记录一餐</Button>
    </header>

    {error ? <div role="alert" className="flex items-center gap-2 text-sm text-[var(--tb-danger)]">
      {error}<Button onClick={() => refresh(n => n + 1)}>重试</Button></div>
      : !items ? <div role="status" className={muted}>正在读取饮食记录…</div>
      : !days.length ? <EmptyState title={day ? '当天还没有记录' : '还没有饮食记录'} icon={<Icon name="meals" className="size-5 text-[var(--tb-warm)]" />}
        action={day ? <Button onClick={() => filter('')}>查看全部日期</Button>
          : <Button tone="quiet" onClick={() => invoke('openCloud').catch(err => setError(errorText(err)))}><Icon name="sync" />云同步设置</Button>} />
      : <div className="grid min-w-0 gap-5">
        {visible.map(group =>
          <section key={group.day} data-meal-day={group.day} className="grid min-w-0 gap-3">
            <DayHeading day={group.day} today={today} count={group.meals.length} />
            <div className="grid min-w-0 gap-[12px]" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, ' + tileWidth + '), 1fr))' }}>
              {group.meals.map(meal => <MealTile key={meal.id} meal={meal} invoke={invoke}
                open={() => setEntry({ meal, day, mode: 'view' })} />)}
            </div>
          </section>)}
      </div>}
    {!error && pages > 1 && <div className="mt-5 flex items-center justify-center gap-3">
      <Button disabled={!current} onClick={() => changePage(current - 1)}>上一页</Button>
      <span className={muted}>{current + 1} / {pages}</span>
      <Button disabled={current + 1 >= pages} onClick={() => changePage(current + 1)}>下一页</Button>
    </div>}
    {entry && <MealDialog key={entry.mode} {...entry} setMode={mode => setEntry({ ...entry, mode })} invoke={invoke} close={() => setEntry(undefined)}
      saved={date => {
        setEntry(undefined)
        if (!entry.meal) filter(day || date !== today ? date : '')
        refresh(n => n + 1)
      }} />}
  </div>
}
