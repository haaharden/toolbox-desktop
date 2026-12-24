import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement, ReactNode, RefObject } from 'react'
import { FloatingPopover } from './popover'

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-warm)]'
const popoverShell = 'box-border rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-elevated)] text-[var(--tb-text)] shadow-[var(--tb-shadow-md)]'
const triggerShell = 'box-border flex min-w-0 items-center rounded-[var(--tb-radius-sm)] border border-solid bg-[var(--tb-surface-subtle)] font-[inherit] text-[14px] leading-5 text-[var(--tb-text)] transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none'

function CalendarIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" className={classes('shrink-0', className)}>
    <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="2" />
    <path d="M5.25 1.75v2.5M10.75 1.75v2.5M2.25 6.5h11.5" />
  </svg>
}

function ClockIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" className={classes('shrink-0', className)}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.75V8l2.25 1.35" />
  </svg>
}

function ChevronIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={classes('shrink-0', className)}>
    <path d="m4.25 6.25 3.75 3.75 3.75-3.75" />
  </svg>
}

function PrevIcon() {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="m9.75 4-4 4 4 4" />
  </svg>
}

function NextIcon() {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="m6.25 4 4 4-4 4" />
  </svg>
}

function CheckIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={classes('shrink-0', className)}>
    <path d="m3.75 8.25 2.75 2.75 5.75-6" />
  </svg>
}

function SmallCloseIcon() {
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
    <path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5" />
  </svg>
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const CALENDAR_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = ISO_DATE.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return { year, month, day }
}

function toIsoDate(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function localTodayIso() {
  const now = new Date()
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

function shiftIsoDate(iso: string, deltaDays: number) {
  const parsed = parseIsoDate(iso)
  if (!parsed) return localTodayIso()
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays))
  return toIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

function formatDateTrigger(iso: string, todayIso: string) {
  const parsed = parseIsoDate(iso)
  if (!parsed) return null
  const weekday = WEEKDAY_CN[new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay()] ?? ''
  const tomorrowIso = shiftIsoDate(todayIso, 1)
  const tag = iso === todayIso ? '今天' : iso === tomorrowIso ? '明天' : undefined
  return { iso, weekday, tag }
}

function buildCalendarGrid(year: number, month: number) {
  // month is 1-12
  const first = new Date(Date.UTC(year, month - 1, 1))
  const startOffset = (first.getUTCDay() + 6) % 7 // Monday = 0
  const cells: { iso: string; day: number; inMonth: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(year, month - 1, 1 - startOffset + i))
    const cy = d.getUTCFullYear()
    const cm = d.getUTCMonth() + 1
    const cd = d.getUTCDate()
    cells.push({ iso: toIsoDate(cy, cm, cd), day: cd, inMonth: cy === year && cm === month })
  }
  return cells
}

export type DatePickerProps = {
  name?: string
  id?: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  required?: boolean
  clearable?: boolean
  disabled?: boolean
  placeholder?: string
  today?: string
  compact?: boolean
  className?: string
  'aria-label'?: string
  'aria-labelledby'?: string
}

export function DatePicker({
  name, id, value, defaultValue = '', onChange, required = false, clearable = false,
  disabled = false, placeholder = '选择日期', today, compact = false, className, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
}: DatePickerProps) {
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue)
  const current = controlled ? value : inner
  const todayIso = today && parseIsoDate(today) ? today : localTodayIso()
  const tomorrowIso = shiftIsoDate(todayIso, 1)

  const [open, setOpen] = useState(false)
  const initialDate = parseIsoDate(current) ?? parseIsoDate(todayIso)!
  const [view, setView] = useState({ year: initialDate.year, month: initialDate.month })
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open])

  function commit(next: string) {
    if (!controlled) setInner(next)
    onChange?.(next)
  }

  function openCalendar() {
    if (disabled) return
    const target = parseIsoDate(current) ?? parseIsoDate(todayIso)!
    setView({ year: target.year, month: target.month })
    setOpen(prev => !prev)
  }

  function shiftMonth(delta: number) {
    setView(prev => {
      const d = new Date(Date.UTC(prev.year, prev.month - 1 + delta, 1))
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }
    })
  }

  const display = current ? formatDateTrigger(current, todayIso) : null
  const cells = useMemo(() => buildCalendarGrid(view.year, view.month), [view.year, view.month])

  return <div ref={containerRef} className={classes(
    triggerShell,
    open ? 'border-[var(--tb-warm)] ring-3 ring-[var(--tb-warm-surface)]' : 'border-[var(--tb-border-strong)] hover:border-[var(--tb-control-border)]',
    disabled && 'opacity-55',
    !compact && 'w-full',
    className,
  )}>
    {name && <input type="date" name={name} value={current} required={required} disabled={disabled}
      tabIndex={-1} aria-hidden="true" className="sr-only"
      onChange={event => commit(event.currentTarget.value)}
      onInvalid={event => { event.preventDefault(); if (!disabled) setOpen(true); triggerRef.current?.focus() }} />}
    <button ref={triggerRef} id={id} type="button" disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}
      data-datepicker-trigger={name ?? ''}
      onClick={openCalendar} title={compact ? display?.iso : undefined}
      className={classes('flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-1.5 rounded-[var(--tb-radius-sm)] border-0 bg-transparent text-left font-[inherit] leading-5 disabled:cursor-default',
        compact ? 'px-2 py-1 text-[12px]' : '@container px-2.5 py-2 text-[14px]', focus)}>
      {display && compact ? <span className="whitespace-nowrap font-medium tabular-nums">{display.tag ?? display.iso.slice(5)}</span>
        : display ? <span className="flex min-w-0 items-center gap-1.5 overflow-hidden tabular-nums">
        <span className="shrink-0 whitespace-nowrap font-medium text-[var(--tb-text)]">{display.iso}</span>
        <span className="hidden whitespace-nowrap text-[12px] text-[var(--tb-muted)] @[142px]:inline">{display.weekday}</span>
        {display.tag && <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[var(--tb-warm)] @[188px]:inline-flex">{display.tag}</span>}
      </span> : <span className="truncate text-[var(--tb-subtle)]">{placeholder}</span>}
      <CalendarIcon className={open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]'} />
    </button>
    {clearable && current && !disabled && <button type="button" aria-label="清除日期" title="清除日期"
      onClick={() => { commit(''); setOpen(false) }}
      className={classes('mr-1.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
      <SmallCloseIcon />
    </button>}
    <FloatingPopover open={open} anchorRef={containerRef} panelRef={panelRef} onClose={() => setOpen(false)}
      minWidth={272} role="dialog" aria-label="选择日期" tabIndex={-1} data-datepicker-popover={name ?? ''}
      className={classes(popoverShell, 'w-[276px] overflow-y-auto overscroll-contain p-3 focus:outline-none')}>
      <div className="mb-2.5 flex items-center justify-between gap-1">
        <button type="button" aria-label="上个月" onClick={() => shiftMonth(-1)}
          className={classes('grid size-7 cursor-pointer place-items-center rounded-[7px] border-0 bg-transparent p-0 text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
          <PrevIcon />
        </button>
        <span className="text-[13px] font-semibold text-[var(--tb-text)] tabular-nums">{view.year}年 {view.month}月</span>
        <button type="button" aria-label="下个月" onClick={() => shiftMonth(1)}
          className={classes('grid size-7 cursor-pointer place-items-center rounded-[7px] border-0 bg-transparent p-0 text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
          <NextIcon />
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-0.5 text-center">
        {CALENDAR_HEADERS.map(day => <span key={day} className="py-1 text-[11px] font-medium text-[var(--tb-subtle)]">{day}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map(cell => {
          const selected = cell.iso === current
          const isToday = cell.iso === todayIso
          return <button key={cell.iso} type="button" data-date={cell.iso} aria-pressed={selected}
            onClick={() => { commit(cell.iso); setOpen(false); triggerRef.current?.focus() }}
            className={classes(
              'relative grid h-8 w-full cursor-pointer place-items-center rounded-[7px] border-0 font-[inherit] text-[13px] tabular-nums transition-[background-color,color,transform] duration-100 motion-reduce:transition-none active:scale-95',
              focus,
              selected
                ? 'bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
                : cell.inMonth
                  ? 'bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]'
                  : 'bg-transparent text-[var(--tb-subtle)]/55 hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-muted)]',
              !selected && isToday && 'font-semibold text-[var(--tb-warm)] ring-1 ring-inset ring-[var(--tb-warm)]/60',
            )}>
            {cell.day}
            {isToday && <span aria-hidden="true" className={classes('absolute bottom-1 size-1 rounded-full', selected ? 'bg-[var(--tb-accent-fg)]' : 'bg-[var(--tb-warm)]')} />}
          </button>
        })}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-1.5 border-0 border-t border-solid border-[var(--tb-border)] pt-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => { commit(todayIso); setOpen(false); triggerRef.current?.focus() }}
            className={classes('min-h-[26px] cursor-pointer rounded-[6px] border border-solid px-2 font-[inherit] text-[12px] font-medium transition-colors',
              focus,
              current === todayIso
                ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] text-[var(--tb-accent-fg)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
            今天
          </button>
          <button type="button" onClick={() => { commit(tomorrowIso); setOpen(false); triggerRef.current?.focus() }}
            className={classes('min-h-[26px] cursor-pointer rounded-[6px] border border-solid px-2 font-[inherit] text-[12px] font-medium transition-colors',
              focus,
              current === tomorrowIso
                ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] text-[var(--tb-accent-fg)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
            明天
          </button>
        </div>
        {clearable && <button type="button" disabled={!current} onClick={() => { commit(''); setOpen(false); triggerRef.current?.focus() }}
          className={classes('min-h-[26px] cursor-pointer rounded-[6px] border-0 bg-transparent px-2 font-[inherit] text-[12px] text-[var(--tb-muted)] transition-colors enabled:hover:bg-[var(--tb-nav-hover)] enabled:hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-40', focus)}>
          清除
        </button>}
      </div>
    </FloatingPopover>
  </div>
}

const VALID_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'))
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'))
const QUICK_TIMES = ['09:00', '12:00', '14:00', '18:00', '20:00', '22:00']
const QUICK_MINUTES = ['00', '15', '30', '45']

function parseTimeString(raw: string): string | null {
  const trimmed = raw.trim().replace(/[：.．\s]+/g, ':')
  if (!trimmed) return null
  let hourStr: string
  let minStr: string
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':')
    if (parts.length !== 2) return null
    hourStr = parts[0] ?? ''
    minStr = parts[1] ?? ''
  } else if (/^\d{3,4}$/.test(trimmed)) {
    const padded = trimmed.padStart(4, '0')
    hourStr = padded.slice(0, 2)
    minStr = padded.slice(2, 4)
  } else if (/^\d{1,2}$/.test(trimmed)) {
    hourStr = trimmed
    minStr = '00'
  } else {
    return null
  }
  if (!/^\d{1,2}$/.test(hourStr) || !/^\d{1,2}$/.test(minStr)) return null
  const hour = Number(hourStr)
  const minute = Number(minStr)
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function isCompleteTimeDraft(raw: string) {
  const trimmed = raw.trim()
  return /^\d{1,2}[:：.．\s]\d{2}$/.test(trimmed) || /^\d{4}$/.test(trimmed)
}

function nowTimeString() {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export type TimePickerTriggerProps = {
  open: boolean
  value: string
  disabled: boolean
  toggle: () => void
  ref: RefObject<HTMLButtonElement | null>
  triggerAttrs: {
    id?: string
    'aria-haspopup': 'dialog'
    'aria-expanded': boolean
    'aria-label'?: string
    'aria-labelledby'?: string
    'data-timepicker-trigger': string
  }
}

export type TimePickerProps = {
  name?: string
  id?: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  onOpenChange?: (open: boolean) => void
  required?: boolean
  clearable?: boolean
  disabled?: boolean
  placeholder?: string
  compact?: boolean
  quickTimes?: readonly string[]
  suggestedTime?: string
  renderTrigger?: (props: TimePickerTriggerProps) => ReactNode
  className?: string
  'aria-label'?: string
  'aria-labelledby'?: string
}

export function TimePicker({
  name, id, value, defaultValue = '', onChange, onOpenChange, required = false, clearable = false,
  disabled = false, placeholder = '未设置', compact = false, quickTimes = QUICK_TIMES, suggestedTime,
  renderTrigger, className, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
}: TimePickerProps) {
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue)
  const current = controlled ? value : inner
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(current)
  const draftRef = useRef(current)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const hiddenInputRef = useRef<HTMLInputElement>(null)
  const hourListRef = useRef<HTMLDivElement>(null)
  const minuteListRef = useRef<HTMLDivElement>(null)

  function changeOpen(next: boolean) {
    setOpen(next)
    onOpenChange?.(next)
  }

  useEffect(() => {
    draftRef.current = current
    setDraft(current)
  }, [current, open])

  const validMatch = VALID_TIME.exec(current)
  const selectedHour = validMatch?.[1] ?? ''
  const selectedMinute = validMatch?.[2] ?? ''
  const suggestedMatch = suggestedTime ? VALID_TIME.exec(suggestedTime) : null
  const fallbackHour = suggestedMatch?.[1] ?? '09'
  const fallbackMinute = suggestedMatch?.[2] ?? '00'

  function syncValue(next: string) {
    if (hiddenInputRef.current) hiddenInputRef.current.value = next
    if (!controlled) setInner(next)
    onChange?.(next)
  }

  function commit(next: string) {
    draftRef.current = next
    setDraft(next)
    syncValue(next)
  }

  const scrollColumnTo = (list: HTMLDivElement | null, index: number) => {
    if (!list || index < 0) return
    const rowHeight = 32
    list.scrollTop = Math.max(0, index * rowHeight - list.clientHeight / 2 + rowHeight / 2)
  }

  useLayoutEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const hourIdx = selectedHour ? Number(selectedHour) : Number(fallbackHour)
      const minuteIdx = selectedMinute ? Number(selectedMinute) : Number(fallbackMinute)
      scrollColumnTo(hourListRef.current, hourIdx)
      scrollColumnTo(minuteListRef.current, minuteIdx)
      panelRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  function applyDraft(closeOnValid = false) {
    const trimmed = draftRef.current.trim()
    if (!trimmed && clearable) {
      commit('')
      if (closeOnValid) { changeOpen(false); triggerRef.current?.focus() }
      return
    }
    const parsed = parseTimeString(trimmed)
    if (parsed) {
      commit(parsed)
      scrollColumnTo(hourListRef.current, Number(parsed.slice(0, 2)))
      scrollColumnTo(minuteListRef.current, Number(parsed.slice(3, 5)))
      if (closeOnValid) { changeOpen(false); triggerRef.current?.focus() }
    } else {
      draftRef.current = current
      setDraft(current)
    }
  }

  function closePopover(focusTrigger = false, useSuggestedIfEmpty = false) {
    const trimmed = draftRef.current.trim()
    if (!trimmed && useSuggestedIfEmpty && !current && suggestedMatch && suggestedTime) {
      commit(suggestedTime)
    } else if (!trimmed && clearable && current) {
      commit('')
    } else {
      const parsed = parseTimeString(trimmed)
      if (parsed && parsed !== current) {
        commit(parsed)
      } else {
        draftRef.current = current
        setDraft(current)
      }
    }
    changeOpen(false)
    if (focusTrigger) triggerRef.current?.focus()
  }

  function pickHour(hour: string) {
    const next = `${hour}:${selectedMinute || fallbackMinute}`
    commit(next)
  }

  function pickMinute(minute: string) {
    const next = `${selectedHour || fallbackHour}:${minute}`
    commit(next)
  }

  function pickFull(time: string) {
    commit(time)
    scrollColumnTo(hourListRef.current, Number(time.slice(0, 2)))
    scrollColumnTo(minuteListRef.current, Number(time.slice(3, 5)))
  }

  function toggleOpen() {
    if (disabled) return
    if (open) closePopover()
    else changeOpen(true)
  }

  const triggerAttrs = {
    id,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    'data-timepicker-trigger': name ?? '',
  }

  return <div ref={containerRef} className={renderTrigger
    ? classes('inline-flex min-w-0 items-center', className)
    : classes(
      triggerShell,
      open ? 'border-[var(--tb-warm)] ring-3 ring-[var(--tb-warm-surface)]' : 'border-[var(--tb-border-strong)] hover:border-[var(--tb-control-border)]',
      disabled && 'opacity-55',
      !compact && 'w-full',
      className,
    )}>
    {name && <input ref={hiddenInputRef} type="time" name={name} value={current} required={required} disabled={disabled}
      tabIndex={-1} aria-hidden="true" className="sr-only"
      onChange={event => commit(event.currentTarget.value)}
      onInvalid={event => { event.preventDefault(); if (!disabled) changeOpen(true); triggerRef.current?.focus() }} />}
    {renderTrigger ? renderTrigger({ open, value: current, disabled, toggle: toggleOpen, ref: triggerRef, triggerAttrs }) : <>
      <button ref={triggerRef} type="button" disabled={disabled}
        {...triggerAttrs}
        onClick={toggleOpen}
        className={classes('flex min-w-0 flex-1 cursor-pointer items-center justify-between rounded-[var(--tb-radius-sm)] border-0 bg-transparent text-left font-[inherit] leading-5 disabled:cursor-default',
          compact ? 'gap-1.5 px-2 py-1 text-[12px]' : 'gap-2 px-3 py-2 text-[14px]', focus)}>
        {current ? <span className="truncate font-medium text-[var(--tb-text)] tabular-nums">{current}</span>
          : <span className="truncate text-[var(--tb-subtle)]">{placeholder}</span>}
        <ClockIcon className={open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]'} />
      </button>
      {clearable && current && !disabled && !compact && <button type="button" aria-label="清除时间" title="清除时间"
        onClick={() => { commit(''); changeOpen(false) }}
        className={classes('mr-1.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
        <SmallCloseIcon />
      </button>}
    </>}
    <FloatingPopover open={open} anchorRef={containerRef} panelRef={panelRef} onClose={() => closePopover(false)}
      minWidth={264} role="dialog" aria-label="选择时间" tabIndex={-1} data-timepicker-popover={name ?? ''}
      className={classes(popoverShell, 'flex w-[268px] flex-col gap-2.5 overflow-hidden p-3 focus:outline-none')}>
      <div className="flex shrink-0 items-center gap-1.5">
        <input type="text" inputMode="numeric" aria-label="输入时间" placeholder={suggestedMatch ? suggestedTime : 'HH:mm'}
          value={draft}
          onChange={event => {
            const next = event.target.value
            draftRef.current = next
            setDraft(next)
            const trimmed = next.trim()
            if (!trimmed && clearable) {
              syncValue('')
              return
            }
            const parsed = parseTimeString(trimmed)
            if (parsed && isCompleteTimeDraft(trimmed)) {
              syncValue(parsed)
              scrollColumnTo(hourListRef.current, Number(parsed.slice(0, 2)))
              scrollColumnTo(minuteListRef.current, Number(parsed.slice(3, 5)))
            }
          }}
          onBlur={() => applyDraft(false)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.stopPropagation()
              applyDraft(true)
            }
          }}
          className="box-border min-w-0 flex-1 rounded-[7px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5 font-[inherit] text-[13px] font-medium text-[var(--tb-text)] tabular-nums placeholder:text-[var(--tb-subtle)] focus:border-[var(--tb-warm)] focus:bg-[var(--tb-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--tb-warm-surface)]" />
        <button type="button" onClick={() => pickFull(nowTimeString())}
          className={classes('min-h-[30px] shrink-0 cursor-pointer rounded-[7px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-2 font-[inherit] text-[12px] font-medium text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
          此刻
        </button>
        {clearable && <button type="button" disabled={!current} onClick={() => { commit(''); changeOpen(false); triggerRef.current?.focus() }}
          className={classes('min-h-[30px] shrink-0 cursor-pointer rounded-[7px] border-0 bg-transparent px-1.5 font-[inherit] text-[12px] text-[var(--tb-muted)] transition-colors enabled:hover:bg-[var(--tb-nav-hover)] enabled:hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-40', focus)}>
          清除
        </button>}
      </div>
      <div className="grid shrink-0 grid-cols-3 gap-1" role="group" aria-label="常用时间">
        {quickTimes.map(time => {
          const active = current === time
          return <button key={time} type="button" data-quick-time={time} aria-pressed={active}
            onClick={() => { commit(time); changeOpen(false); triggerRef.current?.focus() }}
            className={classes(
              'min-h-[26px] cursor-pointer rounded-[6px] border border-solid font-[inherit] text-[12px] tabular-nums transition-[background-color,border-color,color,transform] duration-100 active:scale-95',
              focus,
              active
                ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] font-medium text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]',
            )}>
            {time}
          </button>
        })}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 overflow-hidden rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]">
        <div className="flex min-h-0 min-w-0 flex-col border-0 border-r border-solid border-[var(--tb-border)]">
          <div className="shrink-0 border-0 border-b border-solid border-[var(--tb-border)] py-1 text-center text-[11px] font-medium text-[var(--tb-subtle)]">时</div>
          <div ref={hourListRef} data-time-hours className="grid min-h-[88px] max-h-[180px] flex-1 gap-0.5 overflow-y-auto overscroll-contain p-1">
            {HOURS.map(hour => {
              const active = selectedHour === hour
              return <button key={hour} type="button" data-hour={hour} aria-pressed={active}
                onClick={() => pickHour(hour)}
                className={classes(
                  'h-[30px] w-full shrink-0 cursor-pointer rounded-[6px] border-0 font-[inherit] text-[13px] tabular-nums transition-colors duration-100',
                  focus,
                  active
                    ? 'bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
                    : 'bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]',
                )}>
                {hour}
              </button>
            })}
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="shrink-0 border-0 border-b border-solid border-[var(--tb-border)] py-1 text-center text-[11px] font-medium text-[var(--tb-subtle)]">分</div>
          <div ref={minuteListRef} data-time-minutes className="grid min-h-[88px] max-h-[180px] flex-1 gap-0.5 overflow-y-auto overscroll-contain p-1">
            {MINUTES.map(minute => {
              const active = selectedMinute === minute
              return <button key={minute} type="button" data-minute={minute} aria-pressed={active}
                onClick={() => pickMinute(minute)}
                className={classes(
                  'h-[30px] w-full shrink-0 cursor-pointer rounded-[6px] border-0 font-[inherit] text-[13px] tabular-nums transition-colors duration-100',
                  focus,
                  active
                    ? 'bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
                    : 'bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]',
                )}>
                {minute}
              </button>
            })}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="快捷分钟">
          {QUICK_MINUTES.map(min => {
            const active = selectedMinute === min
            return <button key={min} type="button" onClick={() => { pickMinute(min); scrollColumnTo(minuteListRef.current, Number(min)) }}
              className={classes(
                'min-h-[24px] cursor-pointer rounded-[5px] border border-solid px-1.5 font-[inherit] text-[11px] tabular-nums transition-colors',
                focus,
                active
                  ? 'border-[var(--tb-border-strong)] bg-[var(--tb-accent-surface)] font-semibold text-[var(--tb-text)]'
                  : 'border-[var(--tb-border)] bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]',
              )}>
              :{min}
            </button>
          })}
        </div>
        <button type="button" onClick={() => closePopover(true, true)}
          className={classes('min-h-[26px] shrink-0 cursor-pointer rounded-[6px] border-0 bg-[var(--tb-accent)] px-3 font-[inherit] text-[12px] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)] transition-colors hover:bg-[var(--tb-accent-hover)]', focus)}>
          确定
        </button>
      </div>
    </FloatingPopover>
  </div>
}

export type SelectOption = { value: string; label: string; disabled?: boolean }

function extractOptions(children: ReactNode): SelectOption[] {
  const result: SelectOption[] = []
  const visit = (node: ReactNode) => {
    Children.forEach(node, child => {
      if (!isValidElement(child)) return
      if (child.type === Fragment) {
        visit((child as ReactElement<{ children?: ReactNode }>).props.children)
        return
      }
      if (child.type === 'option') {
        const props = child.props as { value?: string | number; disabled?: boolean; children?: ReactNode }
        const label = Children.toArray(props.children).map(part => typeof part === 'string' || typeof part === 'number' ? String(part) : '').join('')
        const value = props.value !== undefined ? String(props.value) : label
        result.push({ value, label, disabled: Boolean(props.disabled) })
      }
    })
  }
  visit(children)
  return result
}

export type SelectProps = {
  name?: string
  id?: string
  value?: string
  defaultValue?: string
  options?: readonly SelectOption[]
  children?: ReactNode
  disabled?: boolean
  placeholder?: string
  className?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  onValueChange?: (value: string) => void
  onChange?: (event: { target: { value: string }; currentTarget: { value: string } }) => void
}

export function Select({
  name, id, value, defaultValue, options: explicitOptions, children, disabled = false,
  placeholder = '请选择', className, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
  onValueChange, onChange,
}: SelectProps) {
  const items = useMemo(() => explicitOptions ? [...explicitOptions] : extractOptions(children), [explicitOptions, children])
  const controlled = value !== undefined
  const [inner, setInner] = useState(() => defaultValue ?? items[0]?.value ?? '')
  const current = controlled ? value : inner
  const selectedIndex = items.findIndex(item => item.value === current)
  const selected = selectedIndex >= 0 ? items[selectedIndex] : undefined

  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, selectedIndex))
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (justOpened) {
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : Math.max(0, items.findIndex(item => !item.disabled)))
    } else if (open && activeIndex >= items.length && items.length > 0) {
      setActiveIndex(items.length - 1)
    }
  }, [open, selectedIndex, items.length, activeIndex, items])

  useLayoutEffect(() => {
    if (!open) return
    const list = panelRef.current
    const activeEl = list?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
    if (list && activeEl) {
      const top = activeEl.offsetTop
      const bottom = top + activeEl.offsetHeight
      if (top < list.scrollTop) list.scrollTop = top - 4
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4
    }
  }, [open, activeIndex])

  function choose(nextValue: string) {
    if (!controlled) setInner(nextValue)
    onValueChange?.(nextValue)
    onChange?.({ target: { value: nextValue }, currentTarget: { value: nextValue } })
    setOpen(false)
    triggerRef.current?.focus()
  }

  function step(delta: number) {
    if (!items.length) return
    let idx = activeIndex
    for (let i = 0; i < items.length; i++) {
      idx = (idx + delta + items.length) % items.length
      if (!items[idx]?.disabled) { setActiveIndex(idx); return }
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) setOpen(true)
      else step(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) setOpen(true)
      else step(-1)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      const first = items.findIndex(item => !item.disabled)
      if (first >= 0) setActiveIndex(first)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      for (let i = items.length - 1; i >= 0; i--) {
        if (!items[i]?.disabled) { setActiveIndex(i); break }
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) { setOpen(true); return }
      const target = items[activeIndex]
      if (target && !target.disabled) choose(target.value)
    } else if (event.key === 'Tab' && open) {
      setOpen(false)
    }
  }

  return <>
    {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
    <button ref={triggerRef} id={id} type="button" role="combobox" disabled={disabled}
      aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listboxId : undefined}
      aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}
      data-select-trigger={name ?? ''}
      onClick={() => { if (!disabled) setOpen(prev => !prev) }}
      onKeyDown={handleKeyDown}
      className={classes(
        triggerShell,
        'w-full cursor-pointer justify-between gap-2 px-3 py-2 text-left disabled:cursor-default disabled:opacity-55',
        open ? 'border-[var(--tb-warm)] ring-3 ring-[var(--tb-warm-surface)]' : 'border-[var(--tb-border-strong)] hover:border-[var(--tb-control-border)]',
        focus,
        className,
      )}>
      <span className={classes('min-w-0 truncate', selected ? 'text-[var(--tb-text)]' : 'text-[var(--tb-subtle)]')}>
        {selected ? selected.label : placeholder}
      </span>
      <ChevronIcon className={classes('text-[var(--tb-muted)] transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180 text-[var(--tb-warm)]')} />
    </button>
    <FloatingPopover open={open} anchorRef={triggerRef} panelRef={panelRef} onClose={() => setOpen(false)}
      matchWidth id={listboxId} role="listbox" aria-label={ariaLabel} data-select-popover={name ?? ''}
      className={classes(popoverShell, 'max-h-[240px] overflow-y-auto overscroll-contain p-1')}>
      {items.map((item, index) => {
        const isSelected = item.value === current
        const isHighlighted = index === activeIndex
        return <button key={item.value + ':' + index} type="button" role="option"
          aria-selected={isSelected} disabled={item.disabled}
          data-option-index={index} data-value={item.value}
          onMouseEnter={() => { if (!item.disabled) setActiveIndex(index) }}
          onClick={() => { if (!item.disabled) choose(item.value) }}
          className={classes(
            'flex min-h-[32px] w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] border-0 px-2.5 py-1.5 text-left font-[inherit] text-[13px] leading-snug transition-colors duration-100 disabled:cursor-default disabled:opacity-40',
            isSelected
              ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]'
              : isHighlighted
                ? 'bg-[var(--tb-nav-hover)] text-[var(--tb-text)]'
                : 'bg-transparent text-[var(--tb-text)]',
          )}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
          {isSelected && <CheckIcon className="text-[var(--tb-warm)]" />}
        </button>
      })}
    </FloatingPopover>
  </>
}
