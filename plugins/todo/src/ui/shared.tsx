import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Button, Dialog, EmptyState, Input, Select, Textarea } from '@toolbox/ui'
import type { Snapshot } from '../model'

export type Call = (method: string, payload?: unknown) => Promise<unknown>
export type Editor = { type: 'todo' | 'habit' | 'plan' | 'focus' | 'thought' | 'journal' | 'rule' | 'reward' | 'category' | 'settings'; id?: string; parent?: string; template?: 'day' | 'stage' }
export type Open = (editor: Editor) => void
export interface ViewProps { state: Snapshot; call: Call; open: Open }
export const muted = 'm-0 text-sm leading-relaxed text-[var(--tb-muted)]'
export const contentText = 'min-w-0 flex-1 [overflow-wrap:anywhere]'
export const surface = 'min-w-0 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)]'
export const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六']
export { moodLabels } from '../model'
export const statusLabels = { idea: '构想', active: '进行中', completed: '已完成', archived: '已归档' }
export const horizonLabels = { open: '不限期', month: '月度', quarter: '季度', year: '年度', custom: '指定日期' }
export const recurrenceLabels = { none: '不重复', daily: '每日', weekly: '每周', monthly: '每月', yearly: '每年' }
export const triggerLabels = { manual_action: '手动打卡', todo_complete: '完成待办', habit_checkin: '习惯打卡', plan_complete: '完成规划', phone_usage: '手机使用' }

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="grid min-w-0 gap-2">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <h3 className="m-0 text-sm font-semibold text-[var(--tb-text)]">{title}</h3>{actions}
    </div>
    {children}
  </section>
}

export function Blank({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="rounded-[var(--tb-radius)] border border-dashed border-[var(--tb-border)] p-4"><EmptyState {...{ title, action }} /></div>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-sm leading-tight font-semibold">{label}{children}</label>
}

export function Options<T extends string>({ label, name, value, choices, onChange }: {
  label: string; name: string; value?: T; choices: Record<T, string>; onChange?: (next: T) => void
}) {
  return <Field label={label}><Select name={name} defaultValue={value} onChange={onChange ? event => onChange(event.target.value as T) : undefined}>
    {(Object.entries(choices) as [T, string][]).map(([key, caption]) => <option key={key} value={key}>{caption}</option>)}
  </Select></Field>
}

export function TextField({ label, name, value, area = false, required = false, type = 'text', min, placeholder, autoFocus }: {
  label: string; name: string; value?: string | number | null; area?: boolean; required?: boolean; type?: string; min?: number; placeholder?: string; autoFocus?: boolean
}) {
  const props = { name, defaultValue: value ?? '', required, placeholder, autoFocus }
  return <Field label={label}>{area ? <Textarea rows={5} {...props} /> : <Input type={type} min={min} {...props} />}</Field>
}

export function EditorDialog({ title, children, close, lock, save, remove }: {
  title: string; children: ReactNode; close: () => void; lock: (state: boolean) => void
  save: (data: FormData, initial: FormData) => Promise<unknown>; remove?: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const initial = useRef<FormData>(null)
  useLayoutEffect(() => {
    if (form.current) initial.current = new FormData(form.current)
  }, [])
  async function finish(operation: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await operation(); close() }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (initial.current) {
      const opened = initial.current
      void finish(() => save(data, opened))
    }
  }
  return <Dialog open title={title} onClose={busy ? () => {} : close} onBlurLock={lock}>
    <form ref={form} className="grid gap-4" onSubmit={submit}>
      {children}
      {error && <p role="alert" className="m-0 text-sm text-[var(--tb-danger)] [overflow-wrap:anywhere]">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {remove && <Button tone="danger" disabled={busy} onClick={() => confirm ? void finish(remove) : setConfirm(true)}>{confirm ? '确认删除' : '删除'}</Button>}
        <div className="ml-auto flex gap-2"><Button disabled={busy} onClick={close}>取消</Button><Button tone="primary" disabled={busy} type="submit">保存</Button></div>
      </div>
    </form>
  </Dialog>
}

export const formText = (form: FormData, name: string) => String(form.get(name) ?? '')
export const formOptional = (form: FormData, name: string) => formText(form, name) || null
export const formCheck = (form: FormData, name: string) => form.has(name)
export const formNumber = (form: FormData, name: string) => formOptional(form, name) === null ? null : Number(formText(form, name))
