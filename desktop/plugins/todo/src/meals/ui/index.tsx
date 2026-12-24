import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, DatePicker, Dialog, EmptyState, Input, SegmentTrack } from '@toolbox/ui'
import { DietMenuLibrary, DietMinefieldView } from '../../diet/ui'
import { QuickList, UndoRows } from '../../diet/ui/notices'
import type { DietView } from '../../diet/shared'
import { Icon } from '../../ui/icons'
import { MealRewardButton } from '../../ui/autoPoints'
import type { MealRewardConfig } from '../../model'
import { errorText, muted, type Call } from '../../ui/shared'
import { mealLabels, type Meal } from '../shared'
import { MealPrompt } from './prompt'
import { MealDialog, type Entry } from './dialog'
import { dateLabel, localDay } from './format'
import { newSymptom, SymptomDialog, timeline } from './Symptoms'
import type { Symptom } from '../../symptoms/shared'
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
    <span className="text-[12.5px] text-[var(--tb-muted)]">{weekday} · {count} 条</span>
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
      </span>
      {(note || summary) && <span title={note || summary || undefined} className="line-clamp-2 text-[12.5px] leading-[18px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{note || summary}</span>}
      {analysis && <span className="flex min-w-0 items-center gap-1 text-[11.5px] text-[var(--tb-warm)]">
        <Icon name="spark" className="size-3" />
        <span className="truncate" title={summary || undefined}>有分析{note && summary && summary !== note ? ' · ' + summary : ''}</span>
      </span>}
    </span>
  </button>
}

function WebhookDialog({ invoke, close }: Pick<PluginUIProps, 'invoke'> & { close: () => void }) {
  const [status, setStatus] = useState<{ configured: boolean; host: string }>()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void invoke('mealWebhookStatus').then(res => { if (live) setStatus(res as { configured: boolean; host: string }) },
      err => { if (live) setError(errorText(err)) })
    return () => { live = false }
  }, [invoke])
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await task() } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  return <Dialog open size="sm" onClose={() => { if (!busy) close() }} title="饮食分析 Webhook"
    leading={<Icon name="spark" className="size-[18px] text-[var(--tb-warm)]" />}
    footer={<div className="flex flex-wrap items-center justify-end gap-2">
      {status?.configured && <Button tone="quiet" disabled={busy} className="mr-auto !text-[var(--tb-danger)]"
        onClick={() => void run(async () => {
          setStatus(await invoke('saveMealWebhook', '') as { configured: boolean; host: string })
          setUrl(''); setMessage('已清除 Webhook')
        })}>清除</Button>}
      {status?.configured && <Button disabled={busy} onClick={() => void run(async () => {
        const res = await invoke('testMealWebhook') as { count: number }
        setMessage(res.count > 0 ? `已触发（当前 ${res.count} 条待分析）` : '已触发测试请求')
      })}>测试触发</Button>}
      <Button disabled={busy} onClick={close}>关闭</Button>
      <Button tone="primary" disabled={busy || !url.trim()} onClick={() => void run(async () => {
        setStatus(await invoke('saveMealWebhook', url) as { configured: boolean; host: string })
        setUrl(''); setMessage('已加密保存，后续同步到新餐照将自动触发')
      })}>保存</Button>
    </div>}>
    <div className="grid gap-3 text-[13.5px] leading-relaxed">
      <div className={muted}>
        {status?.configured ? `当前状态：已配置（${status.host || '已保存'}）` : '当前状态：未配置'}
      </div>
      <Input type="password" value={url} disabled={busy} placeholder="粘贴 Orca 自动化卡片上的 Webhook URL"
        aria-label="Webhook URL" onChange={e => setUrl(e.currentTarget.value)} />
      <p className={'m-0 text-[12.5px] ' + muted}>新餐照同步后自动 POST；本机加密保存，不同步云端。</p>
      {message && <div role="status" className="text-[13px] text-[var(--tb-success)]">{message}</div>}
      {error && <div role="alert" className="text-[13px] text-[var(--tb-danger)]">{error}</div>}
    </div>
  </Dialog>
}

export function Meals({ invoke, onEvent, toast, request, onHandled, mealReward, call }: Pick<PluginUIProps, 'invoke' | 'onEvent'> & {
  toast?: (text: string) => void; request?: string; onHandled?: () => void; mealReward?: MealRewardConfig; call?: Call
}) {
  const [tab, setTab] = useState<'log' | 'ingredient' | 'seasoning' | 'recipe' | 'notices' | 'minefield'>('log')
  useEffect(() => { if (request) setTab('log') },[request])
  const [items, setItems] = useState<Meal[]>()
  const [guide, setGuide] = useState<DietView>({ version: 1, recipes: [], items: [], notices: [], checks: [], manuals: [], undo: [] })
  const [dietError, setDietError] = useState('')
  const [dietRev, refreshDiet] = useState(0)
  const [error, setError] = useState('')
  const [selectedDay, setDay] = useState<string>()
  const [today, setToday] = useState(() => localDay(new Date()))
  const day = selectedDay ?? today
  useEffect(() => {
    const update = () => setToday(localDay(new Date()))
    const timer = window.setInterval(update, 30_000)
    window.addEventListener('focus', update)
    return () => { clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])
  const [symptoms, setSymptoms] = useState<Symptom[]>([])
  const [symptom, setSymptom] = useState<Symptom>()
  const [kind, setKind] = useState('全部')
  const [page, setPage] = useState(0)
  const [entry, setEntry] = useState<Entry>()
  const [webhookOpen, setWebhookOpen] = useState(false)
  const [revision, refresh] = useState(0)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => onEvent('mealsChanged', () => refresh(n => n + 1)), [onEvent])
  useEffect(() => onEvent('symptomsChanged', () => refresh(n => n + 1)), [onEvent])
  useEffect(() => onEvent('dietChanged', () => refreshDiet(n => n + 1)), [onEvent])
  useEffect(() => {
    let live = true
    void invoke('getDietGuide').then(res => {
      if (live) { setGuide(res as DietView); setDietError('') }
    }, err => { if (live) setDietError(errorText(err)) })
    return () => { live = false }
  }, [invoke, dietRev])
  useEffect(() => {
    let live = true
    void Promise.all([invoke('listMeals'), invoke('listSymptoms')]).then(([data, rows]) => {
      if (!live) return
      const next = data as Meal[]
      setItems(next)
      setSymptoms(rows as Symptom[])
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

  const days = useMemo(() => timeline(items ?? [], symptoms, day, kind), [items, symptoms, day, kind])
  const pages = Math.ceil(days.length / daysPerPage)
  const current = Math.min(page, Math.max(0, pages - 1))
  const visible = days.slice(current * daysPerPage, (current + 1) * daysPerPage)
  function step(offset: number) {
    const date = new Date((day || today) + 'T12:00')
    date.setDate(date.getDate() + offset)
    filter(localDay(date))
  }
  function changePage(next: number) {
    setPage(next)
    top.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  function filter(date: string) { setDay(date === localDay(new Date()) ? undefined : date); changePage(0) }
  return <div data-meals-view ref={top} className="mx-auto w-full min-w-0 max-w-[1100px] text-[var(--tb-text)]">
    <header className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2.5 bg-[var(--tb-bg)] pt-1 pb-3">
      <div className="mr-auto flex flex-wrap items-center gap-3">
        <h1 className="m-0 font-[family-name:var(--tb-display)] text-[19px] font-semibold tracking-[-0.015em]">SIBO</h1>
        <SegmentTrack value={tab} variant="surface" role="tablist" aria-label="SIBO 视图" className="inline-flex min-w-0 flex-wrap gap-0.5 rounded-[9px] bg-[var(--tb-surface-2)] p-0.5">
          {([
            ['log', '记录'],
            ['ingredient', '食材'],
            ['seasoning', '调味料'],
            ['recipe', '食谱'],
            ['notices', '注意事项'],
            ['minefield', '雷区'],
          ] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key}
            data-diet-tab={key} aria-pressed={tab === key} onClick={() => { setTab(key); top.current?.scrollIntoView({block:"start",behavior:"instant"}) }} className={filterButton}>
            {label}
          </button>)}
        </SegmentTrack>
      </div>

      {tab === 'log' && <>
        {call && <MealRewardButton mealReward={mealReward} call={call} toast={toast} />}
        <Button tone="quiet" data-meal-webhook title="饮食分析 Webhook" aria-label="饮食分析 Webhook" onClick={() => setWebhookOpen(true)}><Icon name="spark" /></Button>
        <Button data-add-meal disabled={day > today || !items} onClick={() => setEntry({ day: selectedDay ?? '', mode: 'edit', candidates:items })}><Icon name="meals" />记饮食</Button>
        <Button tone="warm" data-add-symptom onClick={() => setSymptom(newSymptom(selectedDay ?? ''))}><Icon name="pulse" />记症状</Button>
        <div className="flex basis-full flex-wrap items-center gap-2">
          <Button tone="quiet" aria-label="前一天" onClick={() => step(-1)}><Icon name="back" /></Button>
          <DatePicker clearable aria-label="按日期筛选" value={day} onChange={filter}
            placeholder="全部日期" className="!w-[210px] !bg-[var(--tb-surface)]" />
          <Button tone="quiet" aria-label="后一天" disabled={!day || day >= today} onClick={() => step(1)}><Icon name="chevron" /></Button>
          <button type="button" data-meal-today className={filterButton} aria-pressed={day === today} onClick={() => filter(localDay(new Date()))}>今天</button>
          <button type="button" data-meal-all className={filterButton} aria-pressed={!day} onClick={() => filter('')}>全部日期</button>
          <SegmentTrack value={kind} variant="surface" role="group" aria-label="记录类型" className="ml-auto flex gap-0.5 rounded-[9px] bg-[var(--tb-surface-2)] p-0.5">
            {['全部','饮食','症状'].map(v => <button key={v} className={filterButton} aria-pressed={kind === v}
              onClick={() => { setKind(v); changePage(0) }}>{v}</button>)}
          </SegmentTrack>
        </div>
      </>}
    </header>

    {tab === 'log' && !entry && <MealPrompt invoke={invoke} onEvent={onEvent} journal request={request} onHandled={onHandled} />}
    {dietError && <div role="alert" className="mb-3 text-sm text-[var(--tb-danger)]">{dietError}
      <Button onClick={() => refreshDiet(n => n + 1)}>重试</Button></div>}
    {tab === 'ingredient' || tab === 'seasoning' || tab === 'recipe'
      ? <DietMenuLibrary key={tab} section={tab} guide={guide} invoke={invoke} toast={toast} onChanged={() => refreshDiet(n => n + 1)}
          record={recipe => setEntry({ day: '', mode: 'edit', recipe })} />
      : tab === 'notices' ? <QuickList section="notices" guide={guide} invoke={invoke} toast={toast} />
      : tab === 'minefield' ? <DietMinefieldView guide={guide} invoke={invoke} toast={toast} onChanged={() => refreshDiet(n => n + 1)} />
      : <>
        {error ? <div role="alert" className="flex items-center gap-2 text-sm text-[var(--tb-danger)]">
          {error}<Button onClick={() => refresh(n => n + 1)}>重试</Button></div>
          : !items ? <div role="status" className={muted}>正在读取记录…</div>
          : !days.length ? <EmptyState title={day ? '当天还没有记录' : '还没有记录'} icon={<Icon name="meals" className="size-5 text-[var(--tb-warm)]" />}
            action={day ? <Button onClick={() => filter('')}>查看全部日期</Button>
              : <Button tone="quiet" onClick={() => invoke('openCloud').catch(err => setError(errorText(err)))}><Icon name="sync" />云同步设置</Button>} />
          : <div className="grid min-w-0 gap-5">
            {visible.map(group =>
              <section key={group.day} data-meal-day={group.day} className="grid min-w-0 gap-3">
                <DayHeading day={group.day} today={today} count={group.rows.length} />
                <div className="grid min-w-0">
                  {group.rows.map(row =>
                    <div key={'meal' in row ? row.meal.id : row.symptom.id}
                      className="grid min-w-0 grid-cols-[46px_28px_minmax(0,1fr)] items-center gap-3">
                      <time className="text-[14px] font-semibold tabular-nums">{row.time}</time>
                      <span className="relative flex h-full items-center justify-center before:absolute before:inset-y-0 before:w-px before:bg-[var(--tb-border)]">
                        <Icon name={'symptom' in row ? 'pulse' : 'meals'} className={'relative size-7 bg-[var(--tb-bg)] p-1 ' + ('symptom' in row ? 'text-[var(--tb-success)]' : 'text-[var(--tb-warm)]')} />
                      </span>
                      {'meal' in row ? <div className="grid py-1.5"><MealTile meal={row.meal} invoke={invoke}
                        open={() => setEntry({ meal: row.meal, day, mode: 'view' })} /></div> :
                      <button data-symptom={row.symptom.id} onClick={() => setSymptom(row.symptom)}
                        className="my-1.5 grid min-w-0 cursor-pointer gap-1 rounded-[13px] border border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3.5 text-left font-[inherit] text-[14px] hover:border-[var(--tb-warm-border)] [overflow-wrap:anywhere]">
                        <span className="flex flex-wrap items-center gap-2"><strong>{row.symptom.labels.join('、')}</strong>
                          {row.symptom.severity && <span className="rounded-md bg-[var(--tb-surface-2)] px-2 py-0.5 text-xs">{row.symptom.severity}度</span>}
                        </span>
                        {row.symptom.note && <span className="line-clamp-2 text-[13px] text-[var(--tb-muted)]">{row.symptom.note}</span>}
                      </button>}
                    </div>)}
                </div>
              </section>)}
          </div>}
        {!error && pages > 1 && <div className="mt-5 flex items-center justify-center gap-3">
          <Button disabled={!current} onClick={() => changePage(current - 1)}>上一页</Button>
          <span className={muted}>{current + 1} / {pages}</span>
          <Button disabled={current + 1 >= pages} onClick={() => changePage(current + 1)}>下一页</Button>
        </div>}
      </>}
    <UndoRows guide={guide} invoke={invoke} toast={toast} />
    {symptom && <SymptomDialog initial={symptom} invoke={invoke} close={() => setSymptom(undefined)}
      saved={date => { setSymptom(undefined); filter(date); setKind('全部'); refresh(n => n + 1) }} />}
    {entry && <MealDialog guide={guide} key={entry.mode} {...entry} setMode={mode => setEntry({ ...entry, mode })} invoke={invoke} close={() => setEntry(undefined)}
      saved={date => {
        setEntry(undefined)
        setTab('log')
        setKind('全部')
        if (!entry.meal) filter(day || date !== today ? date : '')
        refresh(n => n + 1)
      }} />}
    {webhookOpen && <WebhookDialog invoke={invoke} close={() => setWebhookOpen(false)} />}
  </div>
}
