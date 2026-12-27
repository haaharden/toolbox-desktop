import { useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Dialog, Input, Select, Textarea } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import { mealLabels, textOnly, type Analysis, type Meal, type MealType } from '../shared'
import { localDay, localTime, mealTime } from './format'
import { MealPhoto, PhotoPicker, resizePhoto, Thumbnail } from './photo'

import { mealPrefill, warnings, type DietRecipe, type DietView, type Notice } from '../../diet/shared'
import { MealNotes } from '../../diet/ui/notices'

// All existing meals clients require a valid JPEG for a live record. A text
// attachment is explicit in the UI and excluded from the photo analysis queue.
function textCard() {
  const canvas = document.createElement('canvas')
  canvas.width = 420; canvas.height = 350
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('无法生成文字餐卡，请补充餐照')
  ctx.fillStyle = '#283438'; ctx.fillRect(0,0,420,350)
  ctx.fillStyle = '#ffe7bc'; ctx.textAlign = 'center'
  ctx.font = 'bold 54px "Microsoft YaHei"'; ctx.fillText('文字记录',210,174)
  ctx.font = '28px "Microsoft YaHei"'; ctx.fillText('未附餐照',210,233)
  return canvas.toDataURL('image/jpeg',0.9).split(',')[1]!
}
const riskLabels: Record<string, string> = { low: '低', medium: '中', moderate: '中', high: '高' }
const stamp = (meal: Meal) => meal.dateKey + ' · ' + mealTime(meal)

function AnalysisDetails({ analysis }: { analysis: Analysis }) {
  const foods = analysis.foods.join('、')
  return <section className="grid min-w-0 gap-2.5">
    <div className="flex flex-wrap items-center gap-2">
      <Icon name="spark" className="text-[var(--tb-warm)]" />
      <strong className="font-semibold">饮食分析</strong>
    </div>
    {!analysis.confirmed && <div className={muted}>菜品和配料根据餐照推测，可在备注中更正。</div>}
    {analysis.summary && <div className="whitespace-pre-wrap">{analysis.summary}</div>}
    {foods && foods !== analysis.summary && <div>食物 · {foods}</div>}
    {analysis.riskLevel && analysis.riskLevel !== 'unknown' && <div>风险等级 · {
      Object.hasOwn(riskLabels, analysis.riskLevel) ? riskLabels[analysis.riskLevel] : analysis.riskLevel
    }</div>}
    {analysis.siboNotes && <div className="whitespace-pre-wrap">{analysis.siboNotes}</div>}
    {analysis.detailMarkdown && <div className="whitespace-pre-wrap leading-[1.85]">{analysis.detailMarkdown}</div>}
    {analysis.analyzedAt > 0 && <div className="text-[12px] text-[var(--tb-muted)] tabular-nums">
      {new Date(analysis.analyzedAt).toLocaleString('zh-CN')}
    </div>}
  </section>
}

export type Entry = { candidates?: Meal[]; recipe?: DietRecipe; meal?: Meal; day: string; mode: 'view' | 'edit' | 'delete' }
type Props = Entry & Pick<PluginUIProps, 'invoke'> & {
  guide: Pick<DietView,'items'> & { notices: Pick<Notice,'id'|'text'>[] }
  photoKey?: string
  initialPhoto?: string
  setMode: (mode: Entry['mode']) => void
  close: () => void
  saved: (day: string) => void
}

export function MealDialog({ meal: original, day, mode, setMode, invoke, close, saved, recipe, guide, candidates, photoKey, initialPhoto }: Props) {
  const [when, setWhen] = useState(() => {
    const now = new Date()
    const today = localDay(now)
    return (day && day <= today ? day : today) + 'T' + localTime(now)
  })
  const [kind, setKind] = useState<MealType>(() => {
    const hour = new Date().getHours()
    return original?.mealType ?? (hour < 5 || hour >= 21 ? 'snack' : hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : 'dinner')
  })
  const [selected,select] = useState('')
  const options = candidates?.filter(r => r.dateKey === when.slice(0,10) && r.mealType === kind && textOnly(r)) ?? []
  const meal = original ?? (options.length === 1 ? options[0] : options.find(r => r.id === selected))
  const needsChoice = options.length > 1 && !meal
  const [drafts,setDrafts] = useState<Record<string,string>>({})
  const noteKey = meal?.id ?? ''
  const note = Object.hasOwn(drafts,noteKey) ? drafts[noteKey]! : meal?.note ?? (recipe ? mealPrefill(recipe,guide.items) : '')
  const setNote = (value:string) => setDrafts({ ...drafts, [noteKey]:value })
  const noteLimit = recipe || meal?.fileStem.startsWith('card-') ? 4096 : 240
  const [requestId] = useState(() => crypto.randomUUID().replaceAll('-', ''))
  const submitting = useRef(false)
  const risks = recipe ? warnings(recipe,guide.items) : []
  const [jpeg, setJpeg] = useState(initialPhoto)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const edit = mode === 'edit'
  const remove = mode === 'delete'
  const split = mode === 'view' && !!meal?.analysis
  async function run(task: () => Promise<void>) {
    if (busy || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try { await task() } catch (err) { setError(errorText(err)) } finally { submitting.current = false; setBusy(false) }
  }
  function submit() {
    void run(async () => {
      const current = meal && { id: meal.id, updatedAt: meal.updatedAt }
      if (remove) await invoke('deleteMeal', current)
      else {
        const capturedAt = meal ? undefined : new Date(when).getTime()
        if (!meal && !Number.isFinite(capturedAt)) throw Error('请填写有效的用餐时间。')
        if (capturedAt !== undefined && capturedAt >= new Date().setHours(24, 0, 0, 0)) throw Error('用餐日期不能晚于今天。')
        const card = !!recipe && !jpeg
        await invoke('saveMeal', { ...current, photoKey, capturedAt, mealType: kind, note, jpeg: card ? textCard() : jpeg,
          card, requestId: !meal ? requestId : undefined })
      }
      saved(meal?.dateKey ?? when.slice(0, 10))
    })
  }
  return <Dialog open size={remove ? 'sm' : split ? 'lg' : 'md'} onClose={() => { if (!busy) close() }}
    leading={<Icon name={remove ? 'trash' : 'meals'} className={'size-[18px] ' + (remove ? 'text-[var(--tb-danger)]' : 'text-[var(--tb-warm)]')} />}
    title={remove ? '删除这条饮食记录？' : edit ? meal && textOnly(meal) ? '补充餐照' : meal ? '编辑餐次' : '记录一餐' : mealLabels[meal?.mealType ?? kind]}
    footer={<div className="flex flex-wrap items-center justify-end gap-2">
      {edit || remove ? <>
        <Button data-autofocus={remove || undefined} disabled={busy} onClick={close}>取消</Button>
        <Button tone={remove ? 'danger' : 'primary'} data-meal-submit disabled={busy || needsChoice || (!!(photoKey || candidates) && !jpeg) || (!meal && !jpeg && (!recipe || !note.trim()))} onClick={submit}>
          {busy ? '处理中…' : remove ? '确认删除' : recipe ? '确认记录' : '保存'}
        </Button>
      </> : <>
        <Button tone="quiet" className="mr-auto !text-[var(--tb-danger)]" onClick={() => setMode('delete')}><Icon name="trash" />删除</Button>
        <Button tone="primary" onClick={() => setMode('edit')}><Icon name="edit" />编辑</Button>
      </>}
    </div>}>
    <div className="grid min-w-0 gap-4 text-[14px] leading-relaxed [overflow-wrap:anywhere]">
      {remove && meal ? <>
        <div className="flex items-center gap-3">
          <Thumbnail invoke={invoke} hash={meal.hash} />
          <div className="grid min-w-0 gap-1">
            <strong>{mealLabels[meal.mealType]}</strong>
            <span className={muted}>{stamp(meal)}</span>
            {meal.note && <span className="line-clamp-2">{meal.note}</span>}
          </div>
        </div>
        <p className="m-0">同步后其他设备也会删除，云盘原图保留。</p>
      </> : edit ? <>
        <MealNotes rows={guide.notices} />
        {!!risks.length && <strong className="text-[var(--tb-danger)]">含个人雷区或避免项 · {risks.map(p => p.name).join('、')}</strong>}
        {recipe && !jpeg && <div className={muted}>未附照片存为文字餐卡，不触发分析，可补照。</div>}
        {options.length > 1 && <Select aria-label="选择补照记录" value={selected} onValueChange={select}>
          <option value="">选择要补照的文字记录</option>
          {options.map((m,i) => <option key={m.id} value={m.id}>{i+1}. {mealTime(m)}　{m.note}</option>)}
        </Select>}
        {meal && textOnly(meal) && <span className={muted}>补到原记录　{stamp(meal)}</span>}
        <PhotoPicker hash={meal && !textOnly(meal) ? meal.hash : null} invoke={invoke} jpeg={jpeg} busy={busy}
          select={file => void run(async () => setJpeg(await resizePhoto(file)))}
          reset={() => { setJpeg(undefined); setError('') }} />
        {meal?.analysis && jpeg && <div className={muted}>更换照片后，原分析不再显示。</div>}
        {original ? !textOnly(original) && <div className={muted}>用餐时间　{stamp(original)}</div>
          : <label className="grid min-w-0 gap-1.5 text-[13px] font-medium">用餐时间
            <Input type="datetime-local" max={localDay(new Date()) + 'T23:59'} value={when} disabled={busy}
              onChange={event => setWhen(event.currentTarget.value)} />
          </label>}
        {!photoKey && <div role="group" aria-label="餐次" className="grid grid-cols-4 gap-1 rounded-[11px] bg-[var(--tb-surface-2)] p-1">
          {(Object.keys(mealLabels) as MealType[]).map(key => <button key={key} type="button" disabled={busy}
            aria-pressed={key === kind} onClick={() => setKind(key)}
            className={'cursor-pointer rounded-[8px] border-0 px-1 py-1.5 font-[inherit] text-[13px] transition-colors ' +
              (key === kind ? 'bg-[var(--tb-surface)] font-semibold text-[var(--tb-warm)] shadow-[var(--tb-shadow-xs)]'
                : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {mealLabels[key]}
          </button>)}
        </div>}
        <label className="grid min-w-0 gap-1.5">
          <span className="flex flex-wrap items-center justify-between gap-1 text-[13px] font-medium">备注
            <span className="text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">
              {note.length > noteLimit ? '备注较长，可逐步删减。' : `${note.length} / ${noteLimit}`}
            </span>
          </span>
          <Textarea rows={3} aria-label="备注" value={note} disabled={busy} onChange={event => {
            const next = event.currentTarget.value
            if (next.length <= noteLimit || next.length < note.length) setNote(next)
          }} placeholder="吃了什么，分量如何？" />
        </label>
      </> : meal && <div className={'grid min-w-0 items-start gap-4 ' + (split ? 'min-[640px]:grid-cols-2 min-[640px]:gap-6' : '')}>
        <div className="grid min-w-0 gap-3">
          <MealPhoto invoke={invoke} hash={meal.hash} />
          <div className="flex items-center gap-1.5 text-[13px] text-[var(--tb-muted)] tabular-nums">
            <Icon name="clock" className="size-3.5" />{stamp(meal)}
          </div>
          {meal.note && <div className="whitespace-pre-wrap">{meal.note}</div>}
        </div>
        {meal.analysis && <AnalysisDetails analysis={meal.analysis} />}
      </div>}
      {error && <div role="alert" className="text-[13px] text-[var(--tb-danger)]">{error}</div>}
    </div>
  </Dialog>
}
