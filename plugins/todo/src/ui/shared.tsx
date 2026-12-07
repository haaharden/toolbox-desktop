import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode, RefObject } from 'react'
import { Button, ConfirmDialog, Dialog, Input, Select, Textarea } from '@toolbox/ui'
import type { DialogSize } from '@toolbox/ui'
import type { Snapshot } from '../model'

export type Call = (method: string, payload?: unknown) => Promise<unknown>
export type Editor = { type: 'todo' | 'habit' | 'plan' | 'focus' | 'thought' | 'journal' | 'rule' | 'reward' | 'category' | 'settings'; id?: string; parent?: string; template?: 'review' | 'weekly' }
export type Open = (editor: Editor) => void
export type EditorActions = { saveAndThen: (next: () => void) => void }
export interface ViewProps { state: Snapshot; call: Call; open: Open }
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
