import { useEffect, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, IconButton, Input } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import { dietItemKindLabels, type DietItem, type DietView, type Notice } from '../shared'

type Invoke = Pick<PluginUIProps,'invoke'> & { toast?: (message: string) => void }
type ListProps = Invoke & { guide: DietView }
type Section = 'ingredient' | 'seasoning' | 'notices'
type Row = DietItem | Notice
const caption = (r: Row) => 'name' in r ? r.name : r.text
const cell = 'min-w-0 cursor-text border-0 bg-transparent px-2 py-2 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere] hover:text-[var(--tb-warm)] focus-visible:outline-2 focus-visible:outline-[var(--tb-warm)]'

export function RowForm({ section, invoke, row, amountFirst, close }: Invoke & {
  section: Section; row?: Row; amountFirst?: boolean; close?: () => void
}) {
  const notice = section === 'notices'
  const noun = notice ? '注意事项' : dietItemKindLabels[section]
  const first = useRef<HTMLInputElement>(null)
  const amount = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(row ? caption(row) : '')
  const [qty, setQty] = useState(row && 'safeAmount' in row ? row.safeAmount : '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const valid = !!name.trim() && (notice || !!qty.trim() || !!row)
  useEffect(() => {
    if (row) {
      const input = (amountFirst ? amount : first).current
      input?.focus()
      input?.select()
    }
  }, [amountFirst,row])

  async function save() {
    if (saving.current || !valid) return
    saving.current = true
    setBusy(true)
    setError('')
    const revision = row && { id:row.id, updatedAt:row.updatedAt }
    try {
      if (notice) await invoke('saveDietNotice', { ...revision, text:name })
      else await invoke('saveDietItem', { ...revision, name, kind:section, safeAmount:qty,
        ...(!row && { safety:'caution', extra:{ pending:true, pairing:'', usage:'', base:'' } }) })
      if (row) close?.()
      else { setName(''); setQty(''); close?.(); first.current?.focus() }
    } catch (e) { setError(errorText(e)) }
    finally { saving.current = false; setBusy(false) }
  }

  return <form data-diet-form={row?.id ?? 'add'} autoComplete="off"
    className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
        e.stopPropagation()
        if (row) close?.()
        else { setName(''); setQty(''); setError('') }
      }
    }} onSubmit={e => { e.preventDefault(); void save() }}>
    <Input ref={first} required data-diet-name readOnly={busy} className="!w-0 !min-w-0 flex-1"
      aria-label={notice ? noun : noun + '名称'} placeholder={notice ? '写一条注意事项' : noun + '名称'}
      value={name} onChange={e => setName(e.currentTarget.value)} />
    {!notice && <Input ref={amount} required={!row} data-diet-amount readOnly={busy}
      className="!w-0 !min-w-0 flex-1 tabular-nums" aria-label="我的单餐安全量，数字默认克"
      placeholder="单餐安全量（克）" value={qty} onChange={e => setQty(e.currentTarget.value)} />}
    <IconButton type="submit" tone={row ? 'warm' : 'primary'} label={row ? '保存修改' : '添加' + noun}
      data-diet-save disabled={!valid || busy} className="!size-9"><Icon name={row ? 'check' : 'plus'} className="size-4" /></IconButton>
    {row && <IconButton label="取消修改" onClick={close} disabled={busy}><Icon name="close" /></IconButton>}
    {error && <span className="basis-full text-[13px] text-[var(--tb-danger)]" role="alert">{error}</span>}
  </form>
}

export function QuickList({ section, guide, invoke, toast, manual }: ListProps & {
  section: Section; manual?: () => void
}) {
  const notice = section === 'notices'
  const [query,setQuery] = useState('')
  const [editing,edit] = useState<{row: Row; amount?: boolean}>()
  const [drag,setDrag] = useState<{from:number; to:number; previous:string[]}>()
  const noun = notice ? '注意事项' : dietItemKindLabels[section]
  const q = query.trim().toLowerCase()
  const rows: Row[] = notice ? guide.notices : guide.items.filter(i => i.kind === section &&
    (!q || [i.name,i.safeAmount].join(' ').toLowerCase().includes(q)))
  const run = (method:string, payload:unknown) => void invoke(method,payload).catch(e => toast?.(errorText(e)))
  function move(from:number, to:number, previous:string[]) {
    if (from === to || to < 0 || to >= previous.length) return
    const ids = [...previous]
    ids.splice(to,0,...ids.splice(from,1))
    run('reorderDietNotices',{ids,previous})
  }
  return <div className="mx-auto grid min-w-0 max-w-[760px] gap-3 text-[14px] text-[var(--tb-text)]">
    {!notice && <div className="flex min-w-0 items-center gap-2">
      <Input type="search" className="!min-w-0 flex-1" aria-label={'搜索' + noun}
        placeholder={'搜索' + noun + '或单餐量'} value={query} onChange={e => setQuery(e.currentTarget.value)} />
      {manual && <Button data-read-manual onClick={manual}><Icon name="journal" />离线手册</Button>}
    </div>}
    <RowForm section={section} invoke={invoke} close={() => setQuery('')} />
    {!rows.length && <p className={muted + ' m-0 py-5 text-center'}>{q ? '没有匹配的' + noun : notice
      ? '暂无注意事项' : '暂无记录'}</p>}
    <div className="min-w-0 rounded-[12px] bg-[var(--tb-surface)]" role="list" aria-label={noun}>
      {rows.map((r,index) => {
        const name = caption(r)
        const remove = () => run('removeDietRow',{id:r.id,updatedAt:r.updatedAt,collection:notice ? 'notices' : 'items'})
        const active = editing?.row.id === r.id
        const target = drag?.to === index && drag.from !== index
        return <div key={r.id} role="listitem" data-notice={notice ? r.id : undefined} data-item={!notice ? r.id : undefined}
          className={'flex min-h-12 min-w-0 items-center gap-1 border-0 border-b border-solid border-[var(--tb-border)] px-2 py-1 last:border-b-0 focus-within:bg-[var(--tb-surface-elevated)] hover:bg-[var(--tb-surface-elevated)] ' +
            (target ? 'outline-2 outline-[var(--tb-warm)]' : drag?.from === index ? 'opacity-50' : '')}
          onKeyDown={e => {
            if (!active && !e.repeat && !e.nativeEvent.isComposing && e.key === 'Delete' &&
              e.target instanceof HTMLButtonElement && !e.target.isContentEditable) {
              e.preventDefault(); e.stopPropagation(); remove()
            }
          }}>
          {active ? <RowForm section={section} invoke={invoke} row={editing.row} amountFirst={editing.amount}
            close={() => edit(undefined)} /> : <>
            {notice && <button type="button" data-grip aria-label={'拖动排序 ' + name} title="拖动排序，也可使用上下方向键"
              className="grid size-8 shrink-0 touch-none cursor-grab place-items-center border-0 bg-transparent text-[var(--tb-muted)] select-none hover:text-[var(--tb-text)] active:cursor-grabbing"
              onKeyDown={e => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                e.preventDefault()
                move(index,index + (e.key === 'ArrowUp' ? -1 : 1),rows.map(n => n.id))
              }}
              onPointerDown={e => {
                if (e.button !== 0 || !e.isPrimary) return
                e.currentTarget.setPointerCapture(e.pointerId)
                setDrag({from:index,to:index,previous:rows.map(n => n.id)})
              }}
              onPointerMove={e => {
                if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                const list = e.currentTarget.closest('[role=list]')!
                const area = list.closest('[data-todo-workspace]')
                const box = area?.getBoundingClientRect()
                if (box && (e.clientY < box.top + 36 || e.clientY > box.bottom - 36))
                  area?.scrollBy({top:e.clientY < box.top + 36 ? -18 : 18,behavior:'instant'})
                const hit = [...list.querySelectorAll('[data-notice]')].findIndex(el => e.clientY < el.getBoundingClientRect().bottom)
                const to = hit < 0 ? rows.length - 1 : hit
                if (to !== drag.to) setDrag({...drag,to})
              }}
              onPointerUp={() => { if (drag) move(drag.from,drag.to,drag.previous); setDrag(undefined) }}
              onLostPointerCapture={() => setDrag(undefined)}><Icon name="grip" className="size-5" /></button>}
            <button type="button" className={cell + ' flex-1 whitespace-pre-wrap'} aria-label={'修改' + name}
              onClick={() => edit({row:r})}>{name}</button>
            {'safeAmount' in r && <button type="button" className={cell + ' flex-1 !text-right font-medium whitespace-pre-wrap tabular-nums'}
              aria-label={'修改' + name + '用量'} onClick={() => edit({row:r,amount:true})}>{r.safeAmount || '填单餐量'}</button>}
            <IconButton className="ml-1 !size-8 hover:!text-[var(--tb-danger)]" data-remove label={'删除' + name}
              onClick={remove}><Icon name="trash" className="size-4" /></IconButton>
          </>}
        </div>
      })}
    </div>
  </div>
}

export function UndoRows({ guide, invoke, toast }: ListProps) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!guide.undo.length) return
    tick(Date.now())
    const timer = window.setInterval(() => tick(Date.now()),200)
    return () => clearInterval(timer)
  },[guide.undo])
  if (!guide.undo.length) return null
  return <div aria-live="polite" className="sticky bottom-2 z-20 ml-auto grid max-h-[26vh] w-fit max-w-full gap-1 overflow-y-auto">
    {[...guide.undo].reverse().map(r => r.until > now && <Button key={r.collection + r.id} tone="warm"
      className="!min-w-0 shadow-[var(--tb-shadow-xs)]" aria-label={'撤销删除' + r.label} data-undo={r.id}
      onClick={() => void invoke('undoDietRow',r).catch(e => toast?.(errorText(e)))}>
      <span className="min-w-0 truncate">已删除 {r.label}</span>
      <Icon name="undo" /><strong className="shrink-0 tabular-nums">撤销 {Math.ceil((r.until - now)/1000)}s</strong>
    </Button>)}
  </div>
}

export function MealNotes({ rows }: { rows: Pick<Notice,'id'|'text'>[] }) {
  if (!rows.length) return null
  return <ul aria-label="注意事项" data-meal-notes tabIndex={0}
    className="m-0 flex max-h-[5.5rem] min-w-0 list-none flex-wrap items-center gap-1.5 overflow-y-auto overscroll-contain p-0 text-[12px] leading-5 text-[var(--tb-text)]">
    {rows.map(r => (
      <li key={r.id} className="inline-flex max-w-full items-center rounded-full border border-solid border-[var(--tb-warm-border)]/70 bg-[var(--tb-warm-surface)]/65 px-2.5 py-[2px] text-[12px] leading-snug text-[var(--tb-text)] [overflow-wrap:anywhere]">
        {r.text}
      </li>
    ))}
  </ul>
}
