import { Component, useCallback, useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ComponentPropsWithRef, ComponentPropsWithoutRef, KeyboardEvent, ReactNode, Ref } from 'react'

import { CheckGlyph, SegmentTrack, pressFeedback } from './motion'

export { CheckGlyph, FocusGlyph, SegmentTrack, Strike, motionEnabled, pressFeedback } from './motion'
export { DatePicker, Select, TimePicker } from './pickers'
export type { DatePickerProps, SelectOption, SelectProps, TimePickerProps, TimePickerTriggerProps } from './pickers'
export { Drawer } from './drawer'
export type { DrawerProps, DrawerSize } from './drawer'

const pad = (n: number) => String(n).padStart(2, '0')
export function formatElapsedTime(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60)
}

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-warm)]'
const field = 'box-border min-w-0 w-full rounded-[var(--tb-radius-sm)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] px-3 py-2 font-[inherit] text-[14px] leading-[1.55] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none hover:border-[var(--tb-control-border)] focus:border-[var(--tb-warm)] focus:bg-[var(--tb-surface)] focus:outline-none focus:ring-3 focus:ring-[var(--tb-warm-surface)] disabled:opacity-55'

function mergeRefs<T>(...refs: (Ref<T> | undefined)[]) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(node)
      else if (ref && typeof ref === 'object') (ref as { current: T | null }).current = node
    }
  }
}

function CloseIcon() {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="m4 4 8 8m0-8-8 8" />
  </svg>
}

export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div className={classes('rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)]', className)} {...props} />
}

type Tone = 'primary' | 'warm' | 'neutral' | 'quiet' | 'danger'
const buttonTones: Record<Tone, string> = {
  primary: 'border-transparent bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)] enabled:hover:bg-[var(--tb-accent-hover)]',
  warm: 'border-transparent bg-[var(--tb-warm)] font-semibold text-[var(--tb-warm-fg)] shadow-[var(--tb-warm-glow)] enabled:hover:bg-[var(--tb-warm-hover)]',
  neutral: 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)] font-medium text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)] enabled:hover:border-[var(--tb-control-border)] enabled:hover:bg-[var(--tb-surface-2)]',
  quiet: 'border-transparent bg-transparent font-normal text-[var(--tb-muted)] enabled:hover:bg-[var(--tb-nav-hover)] enabled:hover:text-[var(--tb-text)]',
  danger: 'border-[var(--tb-danger-border)] bg-[var(--tb-surface)] font-medium text-[var(--tb-danger)] enabled:hover:border-[var(--tb-danger)] enabled:hover:bg-[var(--tb-danger-surface)]',
}
const button = 'tb-button box-border inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-solid font-[inherit] text-[13px] transition-[background-color,border-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none enabled:active:scale-[0.98] disabled:cursor-default disabled:opacity-38 ' + focus

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }

export function Button({ tone = 'neutral', type = 'button', className, ...props }: ButtonProps) {
  return <button {...props} type={type} className={classes(button, buttonTones[tone], 'min-h-8 px-3 py-1.5 leading-5', className)} />
}

export function IconButton({ tone = 'quiet', type = 'button', label, className, ...props }: ButtonProps & { label: string }) {
  return <button {...props} type={type} aria-label={label} title={props.title ?? label} className={classes(button, buttonTones[tone], 'size-7 p-0', className)} />
}

export function Input({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return <input {...props} className={classes(field, className)} />
}

export type TextareaProps = ComponentPropsWithRef<'textarea'> & {
  autoGrow?: boolean
  maxHeight?: number
}

export function Textarea({ className, autoGrow = false, maxHeight = 320, ref, onInput, style, ...props }: TextareaProps) {
  const localRef = useRef<HTMLTextAreaElement>(null)
  const rowCount = typeof props.rows === 'number' && props.rows > 0 ? props.rows : 2
  const minHeightPx = Math.min(maxHeight, Math.round(rowCount * 22 + 22))

  const resize = useCallback(() => {
    const el = localRef.current
    if (!el || !autoGrow) return
    if (el.clientWidth <= 0) return
    el.style.height = 'auto'
    const measured = el.scrollHeight
    if (measured <= 0) {
      el.style.height = ''
      return
    }
    const next = Math.max(minHeightPx, Math.min(measured + 2, maxHeight))
    el.style.height = `${next}px`
    el.style.overflowY = measured + 2 > maxHeight ? 'auto' : 'hidden'
  }, [autoGrow, maxHeight, minHeightPx])

  useLayoutEffect(() => {
    if (autoGrow) resize()
  }, [autoGrow, resize, props.value, props.defaultValue])

  useEffect(() => {
    if (!autoGrow) return
    const el = localRef.current
    if (!el) return
    const frame = requestAnimationFrame(resize)
    if (typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(frame)
    let lastWidth = el.clientWidth
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth
      if (width > 0 && width !== lastWidth) {
        lastWidth = width
        resize()
      }
    })
    observer.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [autoGrow, resize])

  return <textarea {...props} ref={mergeRefs(localRef, ref)}
    style={autoGrow ? { minHeight: minHeightPx, maxHeight, ...style } : style}
    onInput={event => {
      if (autoGrow) resize()
      onInput?.(event)
    }}
    className={classes(field, 'px-3 py-2.5 leading-[1.55]', autoGrow ? 'resize-none' : 'resize-y', className)} />
}

const checkboxBorders = {
  default: 'border-[var(--tb-checkbox-border)] hover:border-[var(--tb-text)]/70',
  warm: 'border-[var(--tb-warm)]/80 hover:border-[var(--tb-warm)]',
  success: 'border-[var(--tb-checkbox-border)] hover:border-[var(--tb-success)] checked:!border-[var(--tb-success)] checked:!bg-[var(--tb-success)]',
  warning: 'border-[var(--tb-warning)]/85 hover:border-[var(--tb-warning)]',
  danger: 'border-[var(--tb-danger)]/85 hover:border-[var(--tb-danger)]',
}

export function Checkbox({ children, className, shape = 'square', tone = 'default', ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'children'> & {
  children?: ReactNode
  shape?: 'square' | 'circle'
  tone?: keyof typeof checkboxBorders
}) {
  const circle = shape === 'circle'
  const radius = circle ? 'rounded-full' : 'rounded-[5px]'
  const size = circle ? 'size-[18px]' : 'size-[17px]'
  const fill = circle ? 'bg-transparent' : 'bg-transparent'
  return <label className={classes('inline-flex min-w-0 cursor-pointer items-center gap-2.5 text-[14px] [overflow-wrap:anywhere] has-disabled:cursor-default', circle && !children && '-m-1.5 p-1.5', className)}>
    <span className={classes('relative inline-flex shrink-0', size)}>
      <input {...props} type="checkbox" onChange={event => {
        pressFeedback(event.currentTarget.parentElement)
        props.onChange?.(event)
      }} className={classes(
        'peer m-0 cursor-inherit appearance-none border-[1.5px] border-solid transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none checked:border-[var(--tb-accent)] checked:bg-[var(--tb-accent)] disabled:opacity-50 forced-colors:appearance-auto',
        checkboxBorders[tone], fill, size, radius, focus,
      )} />
      <CheckGlyph className={classes('pointer-events-none absolute inset-0 peer-disabled:opacity-55 forced-colors:invisible', tone === 'success' ? 'text-white' : 'text-[var(--tb-accent-fg)]', size)} />
    </span>
    {children}
  </label>
}

const badgeTones = {
  muted: 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]',
  accent: 'bg-[var(--tb-accent-surface)] text-[var(--tb-text)]',
  warm: 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]',
  warning: 'bg-[var(--tb-warning-surface)] text-[var(--tb-warning)]',
  danger: 'bg-[var(--tb-danger-surface)] text-[var(--tb-danger)]',
  success: 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]',
}

export function Badge({ children, tone = 'muted', className }: { children: ReactNode; tone?: keyof typeof badgeTones; className?: string }) {
  return <span className={classes('inline-flex items-center rounded-full px-2 py-0.5 text-[12px] leading-4 font-medium tabular-nums', badgeTones[tone], className)}>
    {children}
  </span>
}

export function Tabs({ label, items, value, onChange }: {
  label: string; items: { id: string; label: ReactNode; content: ReactNode }[]; value: string; onChange: (id: string) => void
}) {
  const uid = useId()
  const active = items.find(tab => tab.id === value)
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    const next = items[nextIndex]
    if (!next) return
    onChange(next.id)
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus()
  }
  return <>
    <SegmentTrack value={value} role="tablist" aria-label={label} className="inline-flex w-fit max-w-full flex-wrap gap-0.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
      {items.map((tab, index) => {
        const selected = tab === active
        return <button key={tab.id} id={uid + '-tab-' + tab.id} type="button" role="tab" aria-selected={selected}
          aria-controls={selected ? uid + '-content-' + tab.id : undefined} tabIndex={selected ? 0 : -1}
          className={classes('min-h-[28px] cursor-pointer rounded-[7px] border-0 px-3 py-1 font-[inherit] text-[13px] transition-[background-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none active:scale-[0.985]', focus,
            selected ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]' : 'bg-transparent font-normal text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
          onClick={() => onChange(tab.id)} onKeyDown={event => move(event, index)}>{tab.label}</button>
      })}
    </SegmentTrack>
    {active && <div key={active.id} role="tabpanel" tabIndex={0} className={focus} id={uid + '-content-' + active.id}
      aria-labelledby={uid + '-tab-' + active.id}>{active.content}</div>}
  </>
}

export type DialogSize = 'sm' | 'md' | 'lg'
const dialogWidths: Record<DialogSize, string> = {
  sm: 'w-[min(25rem,calc(100vw-2rem))]',
  md: 'w-[min(33rem,calc(100vw-2rem))]',
  lg: 'w-[min(45rem,calc(100vw-2rem))]',
}

export function Dialog({ open, title, leading, footer, formProps, children, onClose, size = 'md' }: {
  open: boolean
  title: string
  leading?: ReactNode
  footer?: ReactNode
  formProps?: ComponentPropsWithRef<'form'>
  children: ReactNode
  onClose: () => void
  size?: DialogSize
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLElement>(null)
  const backdropDown = useRef(false)
  const titleId = useId()

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    dialog.showModal()
    const focusSelector = 'input:not([type="hidden"]):not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]), [tabindex="0"]'
    const target = dialog.querySelector<HTMLElement>('[data-autofocus]')
      ?? bodyRef.current?.querySelector<HTMLElement>(focusSelector)
      ?? footerRef.current?.querySelector<HTMLElement>(focusSelector)
    if (target) target.focus()
    else dialog.focus()
    return () => { dialog.close() }
  }, [open])

  const outsideDialog = (dialog: HTMLDialogElement, clientX: number, clientY: number) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    return clientX < left || clientX > right || clientY < top || clientY > bottom
  }

  const bodyAndFooter = <>
    <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
    {footer && <footer ref={footerRef} className="shrink-0 border-0 border-t border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-3">
      {footer}
    </footer>}
  </>

  return <dialog ref={ref} tabIndex={-1} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}
    onPointerDown={event => {
      const dialog = event.currentTarget
      if (dialog.querySelector('[data-ui-popover]')) {
        backdropDown.current = false
        return
      }
      backdropDown.current = event.target === dialog && outsideDialog(dialog, event.clientX, event.clientY)
    }}
    onClick={event => {
      const dialog = event.currentTarget
      const startedOutside = backdropDown.current
      backdropDown.current = false
      if (!startedOutside || event.target !== dialog || dialog.querySelector('[data-ui-popover]')) return
      if (outsideDialog(dialog, event.clientX, event.clientY)) onClose()
    }}
    className={classes('box-border m-auto max-w-none overflow-hidden rounded-[var(--tb-radius-lg)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] p-0 text-[var(--tb-text)] shadow-[var(--tb-shadow-lg)] backdrop:bg-[var(--tb-overlay)] backdrop:backdrop-blur-[2px] focus:outline-none', dialogWidths[size])}>
    <div className="flex max-h-[min(calc(100dvh-2rem),780px)] flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {leading}
          <h2 id={titleId} className="m-0 min-w-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">{title}</h2>
        </div>
        <IconButton label="关闭" onClick={onClose}><CloseIcon /></IconButton>
      </header>
      {formProps
        ? <form {...formProps} className={classes('flex min-h-0 flex-1 flex-col', formProps.className)}>{bodyAndFooter}</form>
        : bodyAndFooter}
    </div>
  </dialog>
}

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel, onConfirm, onClose, size }: {
  open: boolean; title: string; description: string; confirmLabel: string; cancelLabel: string
  onConfirm: () => void; onClose: () => void; size?: DialogSize
}) {
  return <Dialog {...{ open, title, onClose, size }}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button data-autofocus onClick={onClose}>{cancelLabel}</Button>
      <Button tone="danger" onClick={onConfirm}>{confirmLabel}</Button>
    </div>}>
    <p className="m-0 text-[14px] leading-relaxed text-[var(--tb-muted)]">{description}</p>
  </Dialog>
}

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return <div className="grid min-w-0 justify-items-start gap-2.5 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-6 py-7">
    {icon && <div aria-hidden="true" className="mb-1 grid size-9 place-items-center rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)] shadow-[var(--tb-shadow-xs)]">{icon}</div>}
    <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] leading-snug font-semibold text-[var(--tb-text)]">{title}</h2>
    {description && <p className="m-0 max-w-[44ch] text-[13px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{description}</p>}
    {action && <div className="mt-1">{action}</div>}
  </div>
}

export type ToastMessage = { id: number; text: string; action?: { label: string; onAction: () => void } }

export function ToastHost({ messages, dismiss, dismissLabel }: {
  messages: readonly ToastMessage[]; dismiss: (id: number) => void; dismissLabel: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const hasMessages = messages.length > 0
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof el.showPopover !== 'function') return
    const isOpen = el.matches(':popover-open')
    if (hasMessages && !isOpen) el.showPopover()
    else if (!hasMessages && isOpen) el.hidePopover()
  }, [hasMessages])

  return <div ref={ref} popover="manual" role="status" aria-live="polite"
    className={classes(
      'pointer-events-none fixed inset-auto right-4 bottom-4 left-4 z-50 m-0 h-auto w-auto justify-items-end gap-2 overflow-visible border-0 bg-transparent p-0 text-[var(--tb-text)]',
      hasMessages ? 'grid' : 'hidden',
    )}>
    {messages.map(({ id, text, action }) => <div key={id} className="pointer-events-auto flex w-fit max-w-[min(100%,24rem)] items-center gap-2 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] py-2 pr-2 pl-3.5 text-[13px] shadow-[var(--tb-shadow-md)]">
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
      {action && <Button tone="quiet" className="!min-h-7 !rounded-full !bg-[var(--tb-accent-surface)] !px-2.5 !py-0 !text-[12px] !font-semibold !text-[var(--tb-text)] enabled:hover:!bg-[var(--tb-nav-active)]"
        onClick={() => { try { action.onAction() } finally { dismiss(id) } }}>{action.label}</Button>}
      <IconButton label={dismissLabel} onClick={() => dismiss(id)}><CloseIcon /></IconButton>
    </div>)}
  </div>
}

export class ErrorBoundary extends Component<{ children: ReactNode; fallback: (error: Error) => ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) } }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <Card role="alert" className="m-4 grid justify-items-start gap-3">
      <Badge tone="danger">错误</Badge>
      <div className="w-full min-w-0">{this.props.fallback(error)}</div>
    </Card>
  }
}
