import { useEffect, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Badge, Button, DatePicker, Dialog, EmptyState, Input, Textarea } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText, listCard, muted } from '../../ui/shared'
import { mealLabels, type Meal, type MealType } from '../shared'

const pageSize = 8
const noteLimit = 240
const riskLabels: Record<string, string> = { low: '低', medium: '中', moderate: '中', high: '高' }
const jpegUrl = (jpeg: string) => 'data:image/jpeg;base64,' + jpeg
const pad = (value: number) => String(value).padStart(2, '0')
function localDay(date: Date) { return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') }
function localTime(date: Date) { return pad(date.getHours()) + ':' + pad(date.getMinutes()) }
function stamp(meal: Meal) {
  let time = localTime(new Date(meal.capturedAt))
  try {
    time = new Date(meal.capturedAt).toLocaleTimeString('zh-CN', {
      timeZone: meal.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
  } catch { /* Older records can have an unknown time zone. */ }
  return meal.dateKey + ' · ' + time
}

async function resizePhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 24 * 1024 * 1024)
    throw Error('请选择 24 MB 以内的 JPG、PNG 或 WebP 照片。')
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('无法读取照片，请选择其他图片。') })
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法处理照片，请重试。')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
    if (!jpeg) throw Error('无法转换照片，请重试。')
    return jpeg
  } finally { bitmap.close() }
}

type Rpc = Pick<PluginUIProps, 'invoke'>
function Photo({ invoke, hash, large = false }: Rpc & { hash: Meal['hash']; large?: boolean }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let live = true
    setSrc(undefined)
    if (hash) void invoke('mealPhoto', hash).then(data => {
      if (live) setSrc(jpegUrl(data as string))
    }, () => { if (live) setSrc('') })
    return () => { live = false }
  }, [hash, invoke])
  return src ? <img src={src} alt="餐照" onError={() => setSrc('')}
    className={large ? 'block max-h-[54vh] w-full rounded-lg object-contain' : 'block aspect-[5/3] w-full object-cover'} />
    : <div className={'grid aspect-[5/3] w-full place-items-center bg-[var(--tb-surface-2)] ' + muted}>
      {hash && src === undefined ? '正在加载照片…' : '照片无法显示，请检查同步状态'}
    </div>
}

type Entry = { meal?: Meal; day: string; mode: 'view' | 'edit' | 'delete' }
function MealDialog({ meal, day, mode, setMode, invoke, close, saved }: Entry & Rpc & { setMode: (mode: Entry['mode']) => void; close: () => void; saved: (day: string) => void }) {
  const [when, setWhen] = useState(() => {
    const d = new Date()
    const today = localDay(d)
    return (day && day <= today ? day : today) + 'T' + localTime(d)
  })
  const [kind, setKind] = useState<MealType>(() => {
    const hour = new Date().getHours()
    return meal?.mealType ?? (hour < 5 || hour >= 21 ? 'snack' : hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : 'dinner')
  })
  const [note, setNote] = useState(meal?.note ?? '')
  const [jpeg, setJpeg] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const analysis = meal?.analysis
  const edit = mode === 'edit'
  const remove = mode === 'delete'
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await task() } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  function submit() {
    void run(async () => {
      const current = meal && { id: meal.id, updatedAt: meal.updatedAt }
      if (remove) await invoke('deleteMeal', current)
      else {
        const capturedAt = meal ? undefined : new Date(when).getTime()
        if (!meal && !Number.isFinite(capturedAt)) throw Error('请填写有效的用餐时间。')
        if (capturedAt !== undefined && capturedAt >= new Date().setHours(24, 0, 0, 0)) throw Error('用餐日期不能晚于今天。')
        await invoke('saveMeal', { ...current, capturedAt, mealType: kind, note, jpeg })
      }
      saved(meal?.dateKey ?? when.slice(0, 10))
    })
  }
  return <Dialog open size={remove ? 'sm' : edit ? 'md' : 'lg'} onClose={() => { if (!busy) close() }}
    title={remove ? '删除这条饮食记录？' : edit ? meal ? '编辑餐次' : '记录一餐' : mealLabels[meal?.mealType ?? kind]}
    footer={<div className="flex flex-wrap items-center justify-end gap-2">
      {edit || remove ? <>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button tone={remove ? 'danger' : 'primary'} disabled={busy || (!meal && !jpeg)} onClick={submit}>
          {busy ? '处理中…' : remove ? '确认删除' : '保存'}
        </Button>
      </> : <>
        <Button tone="danger" className="mr-auto" onClick={() => setMode('delete')}>删除</Button>
        <Button tone="primary" onClick={() => setMode('edit')}>编辑</Button>
      </>}
    </div>}>
    <div className="grid gap-3 text-[14px] leading-relaxed [overflow-wrap:anywhere]">
      {meal && <div className={muted}>{stamp(meal)} · {mealLabels[meal.mealType]}</div>}
      {remove ? <div>开启同步后，其他设备也会删除这条记录。云盘中的原图会保留。</div> : edit ? <>
        {!meal && <label className="grid gap-1.5">用餐时间
          <Input type="datetime-local" max={localDay(new Date()) + 'T23:59'} value={when} disabled={busy} onChange={e => setWhen(e.currentTarget.value)} />
        </label>}
        <div role="group" aria-label="餐次" className="grid grid-cols-4 gap-1.5">
          {(Object.keys(mealLabels) as MealType[]).map(key => <Button key={key} disabled={busy} aria-pressed={key === kind}
            tone={key === kind ? 'primary' : 'neutral'} onClick={() => setKind(key)}>{mealLabels[key]}</Button>)}
        </div>
        {jpeg ? <img alt="新餐照预览" className="max-h-[30vh] w-full rounded-lg object-contain" src={jpegUrl(jpeg)} />
          : meal && <Photo invoke={invoke} hash={meal.hash} large />}
        <input type="file" hidden ref={fileInput} accept="image/jpeg,image/png,image/webp" onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void run(async () => setJpeg(await resizePhoto(file)))
        }} />
        <Button disabled={busy} onClick={() => fileInput.current?.click()}>{meal || jpeg ? '更换照片' : '选择餐照'}</Button>
        {analysis && jpeg && <div className={muted}>换成新照片后，原照片的分析将不再显示。</div>}
        <label className="grid gap-1.5">备注
          <Textarea rows={3} value={note} disabled={busy} onChange={e => {
            const next = e.currentTarget.value
            if (next.length <= noteLimit || next.length < note.length) setNote(next)
          }} placeholder="吃了什么，分量如何？" />
          <span className={muted}>{note.length > noteLimit ? '原备注超过 240 字，可逐步删减。' : `${note.length} / ${noteLimit}`}</span>
        </label>
      </> : meal && <>
        <Photo invoke={invoke} hash={meal.hash} large />
        {meal.note && <div className="whitespace-pre-wrap">{meal.note}</div>}
        {analysis && <section className="grid gap-2 rounded-lg bg-[var(--tb-surface-subtle)] p-3">
          <div className="flex flex-wrap items-center gap-2"><strong>饮食分析</strong>
            <Badge tone={analysis.confirmed ? 'success' : 'muted'}>{analysis.confirmed ? '已确认' : '未确认'}</Badge>
            {analysis.analyzedAt > 0 && <span className={muted}>{new Date(analysis.analyzedAt).toLocaleString('zh-CN')}</span>}
          </div>
          {analysis.summary && <div>{analysis.summary}</div>}
          {!!analysis.foods.length && <div>食物 · {analysis.foods.join('、')}</div>}
          {analysis.riskLevel && analysis.riskLevel !== 'unknown' && <div>风险等级 · {
            Object.hasOwn(riskLabels, analysis.riskLevel) ? riskLabels[analysis.riskLevel] : analysis.riskLevel
          }</div>}
          {analysis.siboNotes && <div className="whitespace-pre-wrap">{analysis.siboNotes}</div>}
          {analysis.detailMarkdown && <div className="whitespace-pre-wrap">{analysis.detailMarkdown}</div>}
        </section>}
      </>}
      {error && <div role="alert" className="text-[var(--tb-danger)]">{error}</div>}
    </div>
  </Dialog>
}

export function Meals({ invoke, onEvent }: Pick<PluginUIProps, 'invoke' | 'onEvent'>) {
  const [items, setItems] = useState<Meal[]>()
  const [error, setError] = useState('')
  const [day, setDay] = useState('')
  const [page, setPage] = useState(0)
  const [entry, setEntry] = useState<Entry>()
  const [revision, refresh] = useState(0)
  useEffect(() => onEvent('mealsChanged', () => refresh(n => n + 1)), [onEvent])
  useEffect(() => {
    let live = true
    void invoke('listMeals').then(data => {
      if (!live) return
      const next = data as Meal[]
      setItems(next)
      setError('')
      // Only a read-only view follows sync. Mutations retain the exact revision the user saw.
      setEntry(current => {
        if (current?.mode !== 'view') return current
        const meal = next.find(row => row.id === current.meal?.id)
        return meal && { ...current, meal }
      })
    }, err => { if (live) setError(errorText(err)) })
    return () => { live = false }
  }, [invoke, revision])
  const rows = day ? items?.filter(m => m.dateKey === day) : items
  const pages = Math.ceil((rows?.length ?? 0) / pageSize)
  const current = Math.min(page, Math.max(0, pages - 1))
  function filter(date: string) { setDay(date); setPage(0) }
  return <div data-meals-view className="grid min-w-0 gap-4 text-[var(--tb-text)]">
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="m-0 mr-auto flex items-center gap-2 font-[family-name:var(--tb-display)] text-[18px] font-semibold">饮食记录
        {rows && <Badge>{rows.length} 餐</Badge>}
      </h1>
      <div className="order-last w-full @min-[420px]/workspace:order-none @min-[420px]/workspace:w-36">
        <DatePicker compact clearable aria-label="按日期筛选" value={day} onChange={filter} placeholder="全部日期" />
      </div>
      <Button tone="primary" data-add-meal onClick={() => setEntry({ day, mode: 'edit' })}><Icon name="plus" />记录一餐</Button>
    </div>
    {error ? <div role="alert" className="flex items-center gap-2 text-sm text-[var(--tb-danger)]">
      {error}<Button onClick={() => refresh(n => n + 1)}>重试</Button></div>
      : !rows ? <div role="status" className={muted}>正在读取饮食记录…</div>
      : !rows.length ? <EmptyState title={day ? '当天还没有记录' : '还没有饮食记录'}
        description={day ? undefined : '选择照片记录一餐，或在全局设置的云同步中开启「饮食与照片」来查看手机上的记录。'}
        action={day && <Button onClick={() => filter('')}>查看全部日期</Button>} />
      : <div className="grid min-w-0 grid-cols-1 gap-3 @min-[420px]/workspace:grid-cols-2 @min-[660px]/workspace:grid-cols-3 @min-[900px]/workspace:grid-cols-4">
        {rows.slice(current * pageSize, (current + 1) * pageSize).map(meal =>
          <button key={meal.id} data-meal={meal.id} type="button" onClick={() => setEntry({ meal, day, mode: 'view' })}
            className={listCard + ' flex cursor-pointer flex-col p-0 text-left font-[inherit] text-[var(--tb-text)] transition-colors hover:border-[var(--tb-control-border)]'}>
            <Photo invoke={invoke} hash={meal.hash} />
            <div className="grid w-full gap-1.5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[15px]">
                <strong>{mealLabels[meal.mealType]}</strong>
                {meal.analysis && <Badge tone={meal.analysis.confirmed ? 'success' : 'muted'}>{meal.analysis.confirmed ? '已确认' : '有分析'}</Badge>}
              </div>
              <span className={muted + ' tabular-nums'}>{stamp(meal)}</span>
              <span className="line-clamp-2 text-[13px] leading-relaxed [overflow-wrap:anywhere]">{meal.note || meal.analysis?.summary}</span>
            </div>
          </button>)}
      </div>}
    {pages > 1 && <div className="flex items-center justify-center gap-3">
      <Button disabled={!current} onClick={() => setPage(current - 1)}>上一页</Button>
      <span className={muted}>{current + 1} / {pages}</span>
      <Button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</Button>
    </div>}
    {entry && <MealDialog key={entry.mode} {...entry} setMode={mode => setEntry({ ...entry, mode })} invoke={invoke} close={() => setEntry(undefined)}
      saved={date => { setEntry(undefined); filter(day ? date : ''); refresh(n => n + 1) }} />}
  </div>
}
