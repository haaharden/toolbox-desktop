import { useEffect, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Checkbox, ConfirmDialog, Dialog, Input, Select, Textarea } from '@toolbox/ui'
import { errorText, muted } from '../../ui/shared'
import { Icon } from '../../ui/icons'
import {
  confirmed, dietMealTagLabels, linkedItem, localSlot, matches, mealAt, recipeParts, type Check, type DietMealTag,
  type DietRecipe, type DietView, type Frequency, type Notice, type Trigger,
} from '../shared'

type Invoke = Pick<PluginUIProps, 'invoke'>
const frequencyLabels = { meal: '每餐', daily: '每天', selected: '指定餐别', manual: '按需' }
const triggerLabels = { recipe: '打开食谱', record: '记饮食', time: '指定时间' }
const mealTags = Object.keys(dietMealTagLabels) as DietMealTag[]
const line = 'flex min-w-0 flex-wrap items-center gap-2'
const field = 'grid min-w-0 gap-1.5 text-[13px]'
function toggle<T>(xs: T[], value: T) { return xs.includes(value) ? xs.filter(x => x !== value) : [...xs, value] }

function useSlot() {
  const [slot, setSlot] = useState(() => localSlot(new Date()))
  useEffect(() => {
    const update = () => setSlot(localSlot(new Date()))
    const timer = window.setInterval(update, 15_000)
    window.addEventListener('focus', update)
    return () => { clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])
  return slot
}

function Deck({ rows, checks, invoke, meal, day, timed = false }: Invoke & {
  rows: Notice[]; checks: Check[]; meal: DietMealTag; day: string; timed?: boolean
}) {
  const [skipped, setSkipped] = useState<string[]>([])
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const done = (n: Notice) => confirmed(checks, n, day, meal)
  const pending = rows.filter(n => !done(n))
  const current = pending.find(n => !skipped.includes(n.id))
  if (!rows.length || (timed && !pending.length)) return null
  async function confirm(n: Notice) {
    if (busy) return
    setBusy(true); setError('')
    try { await invoke('confirmDietNotice', { id:n.id, updatedAt:n.updatedAt, dateKey:day, meal }) }
    catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }
  return <section data-diet-deck className="mb-2 grid min-w-0 gap-2 rounded-[12px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-3.5 py-2.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
    <div className={line}>
      <Icon name="bell" className="size-4 text-[var(--tb-warm)]" /><strong>注意事项</strong>
      <span className={muted}>已确认 {rows.length - pending.length} / {rows.length}</span>
      <Button tone="quiet" className="ml-auto !min-h-6 !py-0 !text-xs" onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '展开全部'}
      </Button>
    </div>
    {(expanded ? rows : current ? [current] : []).map(n =>
      <div key={n.id} className={line}>
        <span className="min-w-0 flex-[1_1_160px] whitespace-pre-wrap">
          {n.important && <b className="mr-2 text-[var(--tb-danger)]">重要</b>}{n.text}
        </span>
        {done(n) ? <span className={muted}>已确认</span> : <>
          {!expanded && <Button tone="quiet" disabled={busy} onClick={() => setSkipped([...skipped,n.id])}>
            {pending.some(x => x !== n && !skipped.includes(x.id)) ? '下一条' : '跳过'}
          </Button>}
          <Button data-diet-confirm tone="warm" disabled={busy} onClick={() => void confirm(n)}>已确认</Button>
        </>}
      </div>)}
    {!expanded && !current && !!pending.length && <div className={line}>还有 {pending.length} 条未确认
      <Button tone="quiet" onClick={() => setSkipped([])}>重新查看</Button></div>}
    {error && <p role="alert" className="m-0 text-[var(--tb-danger)]">{error}</p>}
  </section>
}

export function ContextNotices({ guide, invoke, recipe, trigger, meal, note }: Invoke & {
  guide: DietView; recipe?: DietRecipe; trigger: 'recipe' | 'record'; meal?: DietMealTag; note?: string
}) {
  const slot = useSlot()
  const selected = meal ?? slot.meal
  const itemIds = recipe ? recipeParts(recipe, guide.items).flatMap(p =>
    !p.substitute && linkedItem(p, guide.items) ? [p.itemId] : []) : []
  if (note) {
    const entries = note.split(/[、，,；;\n]/).map(v => v.trim())
    for (const i of guide.items) if (entries.includes(i.name) && guide.items.filter(v => v.name === i.name).length === 1) itemIds.push(i.id)
  }
  const rows = guide.notices.filter(n => matches(n, trigger, selected, recipe?.id, itemIds))
  return <Deck key={slot.day + selected} rows={rows} checks={guide.checks} day={slot.day} meal={selected} invoke={invoke} />
}

export function TimedNotices({ invoke, onEvent }: Pick<PluginUIProps,'invoke' | 'onEvent'>) {
  const slot = useSlot()
  const [due, setDue] = useState<{ rows: Notice[]; checks: Check[] }>()
  useEffect(() => {
    let live = true, seq = 0
    const reload = () => {
      const token = ++seq
      void invoke('getDietDue').then(res => {
        if (live && seq === token) setDue(res as typeof due)
      }, () => { if (live && seq === token) setDue(undefined) })
    }
    reload()
    const off = onEvent('dietChanged', reload)
    return () => { live = false; off() }
  }, [invoke, onEvent, slot.time, slot.day])
  return due && <Deck key={slot.day + slot.meal} timed rows={due.rows} checks={due.checks} day={slot.day} meal={slot.meal} invoke={invoke} />
}

function MultiLink({ label, options, ids, change }: {
  label: string; options: { id: string; name: string }[]; ids: string[]; change: (ids: string[]) => void
}) {
  return <div className={field}>
    <Select aria-label={label} value="" onValueChange={id => { if (id) change(toggle(ids,id)) }}>
      <option value="">{label}</option>
      {options.filter(o => !ids.includes(o.id)).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
    </Select>
    {!!ids.length && <div className={line}>{ids.map(id => <Button key={id} onClick={() => change(toggle(ids,id))}>
      {options.find(i => i.id === id)?.name ?? '已删除的关联'} ×</Button>)}</div>}
  </div>
}

function NoticeEditor({ guide, initial, invoke, close }: Invoke & { guide: DietView; initial?: Notice; close: () => void }) {
  const [n, set] = useState<Notice>(initial ?? { id:'', text:'', category:'', important:false, pinned:false, enabled:true,
    frequency:'meal', mealTags:[], triggers:['record'], time:'', recipeIds:[], itemIds:[], base:'', createdAt:0, updatedAt:0, deletedAt:null })
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const linked = !!(n.itemIds.length || n.recipeIds.length)
  async function save(remove = false) {
    if (busy) return
    setBusy(true)
    try {
      if (remove) await invoke('deleteDietNotice', n)
      else {
        if (!linked && n.frequency === 'selected' && n.triggers.includes('time') && n.time &&
          !n.mealTags.includes(mealAt(Number(n.time.slice(0, 2))))) throw Error('指定时间与所选餐别不一致。早餐 05–10 时，午餐 11–15 时，晚餐 16–20 时，其余为加餐。')
        if (linked && n.frequency !== 'manual' && !n.triggers.some(t => t !== 'time')) throw Error('关联事项请选择打开食谱或记饮食')
        await invoke('saveDietNotice', { ...n, text: n.text.trim(), category: n.category.trim(),
          triggers: n.frequency === 'manual' ? [] : n.triggers, time: n.triggers.includes('time') && n.frequency !== 'manual' ? n.time : '' })
      }
      close()
    } catch (err) { setError(errorText(err)); setDeleting(false) }
    finally { setBusy(false) }
  }
  return <>
    <Dialog open title={initial ? '编辑注意事项' : '新增注意事项'} onClose={() => { if (!busy) close() }}
      footer={<div className="grid gap-2">
        {error && <span role="alert" className="text-sm text-[var(--tb-danger)]">{error}</span>}
        <div className={line}>
          {initial && <Button disabled={busy} tone="danger" onClick={() => setDeleting(true)}>删除</Button>}
          <Button className="ml-auto" disabled={busy} onClick={close}>取消</Button>
          <Button data-notice-save disabled={busy || !n.text.trim()} tone="primary" onClick={() => void save()}>保存</Button>
        </div>
      </div>}>
      <div className="grid min-w-0 gap-3 text-[13px]">
        <label className={field}>提醒内容<Textarea rows={2} value={n.text} onChange={e => set({...n,text:e.currentTarget.value})} /></label>
        <label className={field}>场景<Input value={n.category} placeholder="如备料、用餐时" onChange={e => set({...n,category:e.currentTarget.value})} /></label>
        <div className={line}>{(['enabled','important','pinned'] as const).map((k,i) =>
          <Checkbox key={k} checked={n[k]} onChange={() => set({...n,[k]:!n[k]})}>{['启用','重要','置顶'][i]}</Checkbox>)}</div>
        <div className={line}>{(Object.keys(frequencyLabels) as Frequency[]).map(f =>
          <Button key={f} tone={f === n.frequency ? 'warm' : 'neutral'} aria-pressed={f === n.frequency}
            onClick={() => set({...n,frequency:f})}>{frequencyLabels[f]}</Button>)}</div>
        {n.frequency === 'selected' && <div className={line}>{mealTags.map(m =>
          <Checkbox key={m} checked={n.mealTags.includes(m)} onChange={() => set({...n,mealTags:toggle(n.mealTags,m)})}>{dietMealTagLabels[m]}餐</Checkbox>)}</div>}
        {n.frequency !== 'manual' && <div className={line}>{(Object.keys(triggerLabels) as Trigger[]).map(t =>
          <Checkbox key={t} checked={n.triggers.includes(t)} onChange={() => set({...n,triggers:toggle(n.triggers,t)})}>{triggerLabels[t]}</Checkbox>)}
          {n.triggers.includes('time') && <Input aria-label="指定时间" type="time" className="!w-32" value={n.time} onChange={e => set({...n,time:e.currentTarget.value})} />}
        </div>}
        <MultiLink label="关联食谱" options={guide.recipes} ids={n.recipeIds} change={recipeIds => set({...n,recipeIds})} />
        <MultiLink label="关联食材或调味料" options={guide.items.filter(i => i.kind !== 'minefield').map(i => ({id:i.id,name:[i.name,i.category].filter(Boolean).join(' · ')}))}
          ids={n.itemIds} change={itemIds => set({...n,itemIds})} />
        <span className={muted}>{linked ? '仅在匹配任一关联时展示。无关联上下文时不会定时通知。' : '定时事项可在列表中单独开启本机系统通知。'}</span>
      </div>
    </Dialog>
    {deleting && <ConfirmDialog open title="删除这条注意事项？" description={n.text} confirmLabel="删除" cancelLabel="取消" onClose={() => setDeleting(false)} onConfirm={() => void save(true)} />}
  </>
}

export function Notices({ guide, invoke, toast }: Invoke & { guide: DietView; toast?: (s: string) => void }) {
  const [editing, setEditing] = useState<Notice | 'new'>()
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const slot = useSlot()
  const [choice, setMeal] = useState<DietMealTag>()
  const meal = choice ?? slot.meal
  const rows = guide.notices.filter(n => (!category || n.category === category) && (n.text + n.category).includes(query.trim()))
  const run = (action: string, payload: unknown) => void invoke(action,payload).catch(e => toast?.(errorText(e)))
  return <div className="grid min-w-0 gap-3 text-[13px]">
    <div className={line}>
      <Input className="min-w-36 flex-1" aria-label="搜索注意事项" placeholder="搜索提醒或场景" value={query} onChange={e => setQuery(e.currentTarget.value)} />
      <Select aria-label="场景" className="!w-32" value={category} onValueChange={setCategory}>
        <option value="">全部场景</option>
        {[...new Set(guide.notices.map(n => n.category).filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
      </Select>
      <Button data-add-notice tone="warm" onClick={() => setEditing('new')}><Icon name="plus" />新增注意事项</Button>
    </div>
    <div className={line}>
      <span className={muted}>今日确认</span>
      {mealTags.map(m => <Button key={m} tone={meal === m ? 'warm' : 'quiet'} aria-pressed={meal === m} onClick={() => setMeal(m)}>{dietMealTagLabels[m]}餐</Button>)}
    </div>
    {guide.denied && <span role="alert" className="text-[var(--tb-warning)]">系统通知不可用，请检查 Windows 通知权限。应用内仍会显示提醒。</span>}
    {!rows.length && <p className={muted}>{query || category ? '没有匹配的注意事项' : '添加一条注意事项，选择何时提醒自己。'}</p>}
    <div className="divide-y divide-[var(--tb-border)] rounded-xl bg-[var(--tb-surface)]">
      {rows.map(n => {
        const done = confirmed(guide.checks,n,slot.day,meal)
        const canConfirm = n.enabled && (n.frequency !== 'selected' || n.mealTags.includes(meal))
        const canNotify = n.enabled && !n.itemIds.length && !n.recipeIds.length && n.triggers.includes('time') && n.frequency !== 'manual'
        const alerts = guide.alerts.includes(n.id)
        return <div key={n.id} data-notice={n.id} className={line + ' px-4 py-3'}>
          <button className="grid min-w-0 flex-[1_1_250px] cursor-pointer gap-1 border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere]"
            onClick={() => setEditing(n)}>
            <span className="whitespace-pre-wrap text-[14px]">{n.important && <b className="mr-2 text-[var(--tb-danger)]">重要</b>}{n.text}</span>
            <span className={muted}>{[n.category,n.frequency === 'selected' ? n.mealTags.map(t => dietMealTagLabels[t]).join('/') : frequencyLabels[n.frequency],
              ...n.triggers.map(t => t === 'time' ? n.time : triggerLabels[t]), ...n.recipeIds.map(id => guide.recipes.find(r => r.id === id)?.name ?? '已删除食谱'),
              ...n.itemIds.map(id => guide.items.find(i => i.id === id)?.name ?? '已删除条目')].filter(Boolean).join(' · ')}</span>
          </button>
          <div className={line}>
            {canNotify && <Checkbox checked={alerts} onChange={() => run('setDietAlert',{id:n.id,enabled:!alerts})}>本机通知</Checkbox>}
            <Button tone={n.pinned ? 'warm' : 'quiet'} onClick={() => run('saveDietNotice',{...n,pinned:!n.pinned})}>{n.pinned ? '取消置顶' : '置顶'}</Button>
            <Button tone="quiet" onClick={() => run('saveDietNotice',{...n,enabled:!n.enabled})}>{n.enabled ? '停用' : '启用'}</Button>
            <Button onClick={() => setEditing(n)}>编辑</Button>
            {canConfirm && <Button disabled={done} tone="warm" onClick={() => run('confirmDietNotice',{id:n.id,updatedAt:n.updatedAt,dateKey:slot.day,meal})}>{done ? '已确认' : '确认'}</Button>}
          </div>
        </div>
      })}
    </div>
    {editing && <NoticeEditor guide={guide} invoke={invoke} initial={editing === 'new' ? undefined : editing} close={() => setEditing(undefined)} />}
  </div>
}
