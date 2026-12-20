import { useEffect, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Select } from '@toolbox/ui'
import { MealNotes } from '../../diet/ui/notices'
import type { Notice } from '../../diet/shared'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import { mealLabels, type Meal, type PendingPhoto, pendingPhoto } from '../shared'
import { mealTime } from './format'
import { resizePhoto } from './photo'
import { MealDialog } from './dialog'

type Prompt = { enabled:boolean; failed:boolean; due:PendingPhoto | null; rows?:Pick<Notice,'id'|'text'>[] }
type Props = Pick<PluginUIProps,'invoke'|'onEvent'> & { journal?:boolean; request?:string; onHandled?: () => void }

export function MealPrompt({ invoke, onEvent, journal, request, onHandled }: Props) {
  const [status,setStatus] = useState<Prompt>()
  const [error,setError] = useState('')
  const [selected,setSelected] = useState('')
  const [draft,setDraft] = useState<{ jpeg:string; key:string; meal?:Meal }>()
  const [busy,setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    let live = true, seq = 0
    const update = () => {
      const id = ++seq
      void invoke('mealPrompt').then(value => {
        if (!live || id !== seq) return
        const next = value as Prompt | null
        setStatus(next ?? undefined)
        setDraft(old => old && old.key === next?.due?.key ? old : undefined)
      }, () => { if (live && id === seq) setStatus(undefined) })
    }
    const off = ['mealPromptChanged','dietChanged','mealsChanged'].map(name => onEvent(name,update))
    window.addEventListener('focus',update)
    update()
    return () => { live = false; off.forEach(f => f()); window.removeEventListener('focus',update) }
  },[invoke,onEvent])
  const due = status?.due
  useEffect(() => {
    if (!request || !status) return
    onHandled?.()
    if (!due || due.key !== request) return
    panel.current?.scrollIntoView({block:'center',behavior:'instant'})
    if (status.rows?.length || due.cards.length > 1 || document.querySelector('dialog[open]')) return
    void run(async () => {
      const picked = await invoke('pickMealPhoto', request) as { bytes: Uint8Array; type: string; card?: Meal } | null
      if (!picked) return
      const file = new File([new Uint8Array(picked.bytes)], 'photo', { type: picked.type })
      const jpeg = await resizePhoto(file)
      setDraft({ key: request, jpeg, meal: picked.card })
    })
  },[request,status,onHandled])
  useEffect(() => { setSelected(''); setError('') },[due?.key])
  const rows = status?.rows ?? []
  if (!status || (!journal && !status.enabled && !rows.length)) return null
  const current = due && pendingPhoto([], '', new Date())?.key === due.key ? due : undefined
  if (!journal && !current) return null
  const cards = current?.cards ?? []
  const card = cards.length === 1 ? cards[0] : cards.find(m => m.id === selected)
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action() }
    catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  return <section ref={panel} className="mb-3 grid min-w-0 gap-2 text-[13px]">
    {current && <div data-meal-prompt className="grid min-w-0 gap-2 rounded-xl border border-solid border-[var(--tb-warm-border)]/80 bg-[var(--tb-surface)] px-3.5 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon name="meals" className="size-4 shrink-0 text-[var(--tb-warm)]" />
          <strong className="text-[14px] font-semibold">{mealLabels[current.meal]} · {cards.length ? '补一张餐照' : '记录餐照'}</strong>
          {card && <span className={muted + ' truncate text-[12px]'}>{mealTime(card)}　{card.note}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <input type="file" accept="image/jpeg,image/png,image/webp" ref={input} hidden
            onChange={e => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (file) void run(async () => {
                const jpeg = await resizePhoto(file)
                setDraft({ key:current.key, jpeg, meal:card })
              })
            }} />
          <Button tone="quiet" className="!min-h-7 !px-2.5 !text-[12px]" disabled={busy} data-meal-skip
            onClick={() => void run(() => invoke('skipMealPhoto',current.key))}>跳过本餐</Button>
          <Button tone="primary" className="!min-h-7 !px-3 !text-[12px]" data-pick-meal disabled={busy || (!!cards.length && !card)}
            onClick={() => input.current?.click()}>{cards.length ? '补到原记录' : '选择餐照'}</Button>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="flex min-w-0 items-start gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2">
          <span className="shrink-0 pt-[3px] text-[11.5px] font-medium text-[var(--tb-subtle)]">注意</span>
          <MealNotes rows={rows} />
        </div>
      )}
      {cards.length > 1 && <Select aria-label="选择补照记录" value={selected} onValueChange={setSelected}>
        <option value="">选择要补照的文字记录</option>
        {cards.map((m,i) => <option key={m.id} value={m.id}>{i+1}. {mealTime(m)}　{m.note}</option>)}
      </Select>}
    </div>}
    {journal && <div className="flex flex-wrap items-center gap-2">
      <Button tone="quiet" data-meal-notify disabled={busy} aria-pressed={status.enabled}
        onClick={() => void run(() => invoke('setMealNotifications',!status.enabled))}>
        <Icon name="bell" />本机三餐通知 · {status.enabled ? '已开启' : '已关闭'}
      </Button>
      {status.failed && <span className={muted}>系统通知不可用，仍可在应用内查看。</span>}
    </div>}
    {error && <span role="alert" className="text-[var(--tb-danger)]">{error}</span>}
    {current && draft && draft.key === current.key && <MealDialog day={current.day} mode="edit" setMode={() => {}}
      invoke={invoke} guide={{items:[],notices:rows}} meal={draft.meal} photoKey={draft.key} initialPhoto={draft.jpeg}
      close={() => setDraft(undefined)} saved={() => setDraft(undefined)} />}
  </section>
}
