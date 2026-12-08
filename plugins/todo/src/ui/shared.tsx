import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode, RefObject } from 'react'
import { Button, ConfirmDialog, Dialog, Input, Select, Textarea } from '@toolbox/ui'
import type { DialogSize } from '@toolbox/ui'
import { dayKey, dayMs, isDateKey } from '../dates'
import type { Plan, Snapshot, Todo } from '../model'

export type Call = (method: string, payload?: unknown) => Promise<unknown>
export type Editor = {
  type: 'todo' | 'habit' | 'plan' | 'thought' | 'journal' | 'rule' | 'reward' | 'category' | 'settings'
  id?: string
  parent?: string
  template?: 'review' | 'weekly'
  bucket?: 'active' | 'radar'
  stage?: 'now' | 'next' | 'later'
}
export type Open = (editor: Editor) => void
export type DrawerTarget = { kind: 'todo'; id: string } | { kind: 'plan'; id: string }
export type OpenDrawer = (target: DrawerTarget) => void
export type EditorActions = { saveAndThen: (next: () => void) => void }
export interface ViewProps {
  state: Snapshot
  call: Call
  open: Open
  openDrawer?: OpenDrawer
  toast?: (text: string) => void
}
export const muted = 'm-0 text-[13px] leading-relaxed text-[var(--tb-muted)]'
export const contentText = 'min-w-0 flex-1 [overflow-wrap:anywhere]'
export const dividers = '[&>*+*]:border-0 [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-[var(--tb-border)]'
export const reveal = '[@media(hover:hover)_and_(pointer:fine)_and_(min-width:840px)]:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-within:opacity-100'
export const localDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })
export const localTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const localDateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

export function errorText(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason)
  return message.replace(/^(?:Error: )?Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function appendGroup<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const group = groups.get(key)
  if (group) group.push(value)
  else groups.set(key, [value])
}

export const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六']
export { moodLabels } from '../model'
export const statusLabels = { idea: '构想', active: '进行中', completed: '已完成', archived: '已归档' }
export const horizonLabels = { open: '不限期', month: '月度', quarter: '季度', year: '年度', custom: '指定日期' }
export const recurrenceLabels = { none: '不重复', daily: '每日', weekly: '每周', monthly: '每月', yearly: '每年' }
export const triggerLabels = { manual_action: '手动打卡', todo_complete: '完成待办', habit_checkin: '习惯打卡', plan_complete: '完成规划', phone_usage: '手机使用' }

export const priorityLabels: Record<Todo['priority'], string> = {
  p0: 'P0 紧急',
  p1: 'P1 重要',
  p2: 'P2 常规',
  p3: 'P3 暂缓',
}
export const priorityShort: Record<Todo['priority'], string> = {
  p0: 'P0',
  p1: 'P1',
  p2: 'P2',
  p3: 'P3',
}
export const priorityRank: Record<Todo['priority'], number> = { p0: 0, p1: 1, p2: 2, p3: 3 }

export const energyLabels: Record<NonNullable<Todo['energy']>, string> = {
  deep: '高脑力深度',
  steady: '常规推进',
  quick: '5分钟顺手',
}
export const energyShort: Record<NonNullable<Todo['energy']>, string> = {
  deep: '深度',
  steady: '常规',
  quick: '顺手',
}

export const quietControl = 'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[7px] border-0 bg-transparent px-1.5 py-1 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-45'
export const timeSlotLabels: Record<NonNullable<Todo['timeSlot']>, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚间',
  any: '随时',
}
export const planStageLabels: Record<NonNullable<Plan['stage']>, string> = {
  now: '当前主攻',
  next: '近期排期',
  later: '远期孵化',
}
export const planWeightLabels: Record<NonNullable<Plan['weight']>, string> = {
  primary: '主线',
  secondary: '支线',
  maintenance: '维护',
}
export const planWeightRank: Record<NonNullable<Plan['weight']>, number> = {
  primary: 0,
  secondary: 1,
  maintenance: 2,
}

export const planColorPalette: Record<string, { label: string; dot: string }> = {
  pine: { label: '松绿', dot: 'var(--tb-plan-pine)' },
  terracotta: { label: '赤陶', dot: 'var(--tb-plan-terracotta)' },
  amber: { label: '琥珀', dot: 'var(--tb-plan-amber)' },
  slate: { label: '石板', dot: 'var(--tb-plan-slate)' },
  indigo: { label: '靛蓝', dot: 'var(--tb-plan-indigo)' },
  rose: { label: '暮红', dot: 'var(--tb-plan-rose)' },
}

export function planDotColor(paint: string | undefined) {
  return (paint ? planColorPalette[paint]?.dot : undefined) ?? planColorPalette.pine!.dot
}

export function todoDates(task: Todo): string[] {
  const dates: string[] = []
  const remDate = task.reminder?.nextAt != null ? dayKey(task.reminder.nextAt) : task.reminder?.date
  if (remDate && isDateKey(remDate)) dates.push(remDate)
  if (task.planScope === 'day' && task.planTarget && isDateKey(task.planTarget)) dates.push(task.planTarget)
  return dates.sort()
}

export function taskTargetDate(task: Todo): string | null {
  return todoDates(task)[0] ?? null
}

export function daysBetween(targetDate: string, today: string): number {
  return Math.round((Date.parse(targetDate + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / dayMs)
}

export function effectivePlanStage(item: Plan): NonNullable<Plan['stage']> {
  if (item.stage) return item.stage
  if (item.status === 'idea') return 'later'
  return 'now'
}

export function effectivePlanWeight(item: Plan): NonNullable<Plan['weight']> {
  return item.weight ?? 'primary'
}

export async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(area)
      return ok
    } catch {
      return false
    }
  }
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="grid min-w-0 gap-2">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">{title}</h3>{actions}
    </div>
    {children}
  </section>
}

export function PageTitle({ children, detail }: { children: ReactNode; detail?: ReactNode }) {
  return <header className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
    <h2 className="m-0 font-[family-name:var(--tb-display)] text-[20px] leading-tight font-semibold text-[var(--tb-text)]">{children}</h2>
    {detail && <span className="text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">{detail}</span>}
  </header>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-[13px] leading-tight font-semibold text-[var(--tb-text)]">{label}{children}</label>
}

export function FieldGroup({ label, children }: { label: string; children: (labelId: string) => ReactNode }) {
  const labelId = useId()
  return <div className="grid min-w-0 gap-1.5">
    <span id={labelId} className="text-[13px] leading-tight font-semibold text-[var(--tb-text)]">{label}</span>
    {children(labelId)}
  </div>
}

export function Options<T extends string>({ label, name, value, choices, onChange }: {
  label: string; name: string; value?: T; choices: Record<T, string>; onChange?: (next: T) => void
}) {
  const items = (Object.entries(choices) as [T, string][]).map(([key, caption]) => ({ value: key, label: caption }))
  return <FieldGroup label={label}>{labelId =>
    <Select name={name} defaultValue={value} value={onChange ? value : undefined} options={items} aria-labelledby={labelId}
      onValueChange={onChange ? next => onChange(next as T) : undefined} />
  }</FieldGroup>
}

export function TextField({ label, name, value, area = false, rows = 5, autoGrow = false, maxHeight, required = false, type = 'text', min, placeholder, autoFocus }: {
  label: string; name: string; value?: string | number | null; area?: boolean; rows?: number; autoGrow?: boolean; maxHeight?: number; required?: boolean; type?: string; min?: number; placeholder?: string; autoFocus?: boolean
}) {
  const props = { name, defaultValue: value ?? '', required, placeholder, autoFocus, ...(autoFocus ? { 'data-autofocus': '' } : {}) }
  return <Field label={label}>{area ? <Textarea rows={rows} autoGrow={autoGrow} maxHeight={maxHeight} {...props} /> : <Input type={type} min={min} {...props} />}</Field>
}

const formSignature = (form: FormData) => JSON.stringify([...form.entries()].map(([key, value]) => [key, String(value)]))

export function EditorDialog({ title, leading, size, children, close, save, remove, actionsRef }: {
  title: string; leading?: ReactNode; size?: DialogSize; children: ReactNode; close: () => void
  save: (data: FormData, initial: FormData) => Promise<unknown>; remove?: () => Promise<unknown>
  actionsRef?: RefObject<EditorActions | null>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const initial = useRef<FormData>(null)
  useLayoutEffect(() => {
    if (form.current) initial.current = new FormData(form.current)
  }, [])
  async function finish(operation: () => Promise<unknown>, after: () => void = close) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await operation(); after() }
    catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  if (actionsRef) {
    actionsRef.current = {
      saveAndThen: next => {
        if (busy) return
        const node = form.current
        const opened = initial.current
        if (!node || !opened) { next(); return }
        const data = new FormData(node)
        if (formSignature(data) === formSignature(opened)) { next(); return }
        if (!node.reportValidity()) return
        void finish(() => save(data, opened), next)
      },
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (initial.current) {
      const opened = initial.current
      void finish(() => save(data, opened))
    }
  }
  function dismiss() {
    if (!busy) close()
  }
  return <>
    <Dialog open title={title} leading={leading} size={size} onClose={dismiss}
      formProps={{
        ref: form,
        onSubmit: submit,
        onKeyDown: event => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            form.current?.requestSubmit()
          }
        },
      }}
      footer={<div className="grid gap-2.5">
        {error && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger)]/25 bg-[var(--tb-danger-surface)] px-3 py-2 text-[13px] text-[var(--tb-danger)] [overflow-wrap:anywhere]">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {remove && <Button tone="danger" disabled={busy} onClick={() => setConfirm(true)}>删除</Button>}
          <div className="ml-auto flex gap-2"><Button disabled={busy} onClick={dismiss}>取消</Button><Button tone="primary" disabled={busy} type="submit">保存</Button></div>
        </div>
      </div>}>
      <div className="grid gap-3.5">{children}</div>
    </Dialog>
    {remove && confirm && <ConfirmDialog open size="sm" title="确认删除" description="删除此记录？如果有子项目，也会一并删除。"
      confirmLabel="确认删除" cancelLabel="取消" onClose={() => setConfirm(false)} onConfirm={() => {
        setConfirm(false)
        void finish(remove)
      }} />}
  </>
}

export const formText = (form: FormData, name: string) => String(form.get(name) ?? '').replace(/\r\n?/g, '\n')
export const formOptional = (form: FormData, name: string) => formText(form, name) || null
export const formCheck = (form: FormData, name: string) => form.has(name)
export const formNumber = (form: FormData, name: string) => formOptional(form, name) === null ? null : Number(formText(form, name))
