import { useRef, useState } from 'react'
import { Button, DatePicker, Dialog, Input } from '@toolbox/ui'
import type { PluginUIProps } from '@toolbox/sdk'
import type { Symptom } from '../../symptoms/shared'
import { Icon } from '../../ui/icons'
import { errorText } from '../../ui/shared'
import { localDay, localTime, mealTime } from './format'
import type { Meal } from '../shared'

export function newSymptom(day: string): Symptom {
  const now = new Date()
  return { id: crypto.randomUUID(), occurredAt: (day || localDay(now)) + 'T' + localTime(now),
    labels: [], severity: '', note: '', createdAt: 0, updatedAt: 0, deletedAt: null }
}

export function timeline(meals: Meal[], symptoms: Symptom[], day: string, kind: string) {
  const rows = [
    ...(kind === '症状' ? [] : meals.map(meal => ({ date: meal.dateKey, time: mealTime(meal), stamp: meal.capturedAt, meal }))),
    ...(kind === '饮食' ? [] : symptoms.map(symptom => ({
      date: symptom.occurredAt.slice(0, 10), time: symptom.occurredAt.slice(11), stamp: symptom.createdAt, symptom,
    }))),
  ].filter(r => !day || r.date === day).sort((a, b) =>
    b.date.localeCompare(a.date) || a.time.localeCompare(b.time) || a.stamp - b.stamp)
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    if (!groups.has(row.date)) groups.set(row.date, [])
    groups.get(row.date)!.push(row)
  }
  return Array.from(groups, ([day, rows]) => ({ day, rows }))
}

const common = ['腹胀', '腹痛', '排气', '腹泻', '便秘', '恶心', '反酸', '嗳气']
const chip = 'cursor-pointer rounded-full bg-[var(--tb-surface)] border border-solid border-[var(--tb-border)] px-3.5 py-1.5 text-[13px] text-[var(--tb-muted)] hover:text-[var(--tb-text)] aria-pressed:bg-[var(--tb-warm-surface)] aria-pressed:border-[var(--tb-warm)] aria-pressed:text-[var(--tb-warm)]'
export function SymptomDialog({ initial, invoke, close, saved }: Pick<PluginUIProps, 'invoke'> & {
  initial: Symptom; close: () => void; saved: (date: string) => void
}) {
  const [day, setDay] = useState(initial.occurredAt.slice(0, 10))
  const [time, setTime] = useState(initial.occurredAt.slice(11))
  const [selected, setSelected] = useState(initial.labels.filter(s => common.includes(s)))
  const [custom, setCustom] = useState(initial.labels.filter(s => !common.includes(s)).join('、'))
  const [severity, setSeverity] = useState(initial.severity)
  const [note, setNote] = useState(initial.note)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const labels = Array.from(new Set([...selected, ...custom.split(/[、,，]/).map(s => s.trim()).filter(Boolean)]))
  function dismiss() {
    if (busy) return
    if (deleting) { setDeleting(false); return }
    const changed = day + 'T' + time !== initial.occurredAt || initial.note !== note || severity !== initial.severity ||
      labels.length !== initial.labels.length || labels.some(label => !initial.labels.includes(label))
    if (!changed || window.confirm('放弃未保存的修改？')) close()
  }
  async function submit() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await invoke(deleting ? 'deleteSymptom' : 'saveSymptom', { ...initial, occurredAt: day + 'T' + time, labels, severity, note: note.trim() })
      saved(deleting ? initial.occurredAt.slice(0, 10) : day)
    } catch (reason) {
      setError(errorText(reason))
      lock.current = false
      setBusy(false)
    }
  }
  return <Dialog open size="sm" title={deleting ? '确认删除这条症状记录？' : initial.updatedAt ? '编辑症状' : '记症状'}
    leading={<Icon name="pulse" className="size-5 text-[var(--tb-success)]" />}
    onClose={dismiss}
    footer={<div className="flex items-center justify-end gap-2">
      {!!initial.updatedAt && !deleting && <Button tone="quiet" className="mr-auto !text-[var(--tb-danger)]" disabled={busy} onClick={() => setDeleting(true)}>删除</Button>}
      <Button disabled={busy} onClick={dismiss}>取消</Button>
      <Button data-save-symptom tone="primary" disabled={busy || (!deleting && (!labels.length || !time || !day))} onClick={submit}>{deleting ? '确认删除' : '保存'}</Button>
    </div>}>
    {deleting ? <p>{initial.occurredAt.replace('T', ' ')} · {initial.labels.join('、')}</p> :
    <div className="grid gap-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">发生时间
        <DatePicker aria-label="发生日期" value={day} onChange={setDay} className="!w-[152px]" />
        <Input aria-label="发生时刻" type="time" value={time} onChange={e => setTime(e.target.value)} className="!w-[116px]" />
      </div>
      <div className="grid gap-2"><strong>症状 · 可多选</strong>
        <div className="flex flex-wrap gap-2">
          {common.map(item => <button className={chip} key={item} aria-pressed={selected.includes(item)}
            onClick={() => setSelected(selected.includes(item) ? selected.filter(s => s !== item) : [...selected, item])}>{item}</button>)}
        </div>
        <Input aria-label="自定义症状" placeholder="其他症状，可用顿号分隔" value={custom} onChange={e => setCustom(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">程度
        {(['', '轻', '中', '重'] as const).map(v => <button className={chip} key={v} aria-pressed={severity === v}
          onClick={() => setSeverity(v)}>{v || '不选'}</button>)}
      </div>
      <textarea aria-label="症状备注" className="resize-y rounded-lg border border-[var(--tb-border)] bg-[var(--tb-surface)] p-3 font-[inherit]"
        rows={3} placeholder="备注（选填）" value={note} onChange={e => setNote(e.target.value)} />
    </div>}
    {error && <div role="alert" className="text-[var(--tb-danger)]">{error}</div>}
  </Dialog>
}
