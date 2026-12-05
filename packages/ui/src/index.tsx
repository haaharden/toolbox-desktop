import { Component, useId, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ComponentPropsWithRef, ComponentPropsWithoutRef, KeyboardEvent, ReactNode } from 'react'

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-accent)]'
const field = 'box-border min-w-0 w-full rounded-[var(--tb-radius-sm)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-3 py-1.5 font-[inherit] text-sm leading-5 text-[var(--tb-text)] placeholder:text-[var(--tb-muted)] transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none focus:border-[var(--tb-accent)] focus:ring-3 focus:ring-[var(--tb-accent-surface)] disabled:opacity-55 ' + focus

function CloseIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="m4 4 8 8m0-8-8 8" />
  </svg>
}

export function PluginTopBar({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return <div className="flex min-h-12 min-w-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--tb-border)] px-4 py-2">
    <h2 className="m-0 min-w-0 truncate font-[family-name:var(--tb-display)] text-base font-semibold tracking-[-0.015em]">{title}</h2>
    {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
  </div>
}

export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div className={classes('rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)]', className)} {...props} />
}

type Tone = 'primary' | 'neutral' | 'quiet' | 'danger'
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
const variants: Record<ButtonVariant, string> = {
  primary: 'border-transparent bg-[var(--tb-accent)] text-[var(--tb-accent-fg)] enabled:hover:bg-[var(--tb-accent-hover)]',
  secondary: 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)] enabled:hover:border-[var(--tb-border-strong)] enabled:hover:bg-[var(--tb-surface-2)]',
  ghost: 'border-transparent bg-transparent text-[var(--tb-muted)] enabled:hover:bg-[var(--tb-surface-2)] enabled:hover:text-[var(--tb-text)]',
  danger: 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-danger)] enabled:hover:border-[var(--tb-danger)] enabled:hover:bg-[var(--tb-danger-surface)]',
}
const toneVariants: Record<Tone, ButtonVariant> = { primary: 'primary', neutral: 'secondary', quiet: 'ghost', danger: 'danger' }
const button = 'tb-button box-border inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 border border-solid font-[inherit] text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none disabled:cursor-default disabled:opacity-55 ' + focus

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; variant?: ButtonVariant }

export function Button({ tone = 'neutral', variant = toneVariants[tone], type = 'button', className, ...props }: ButtonProps) {
  return <button {...props} type={type} className={classes(button, variants[variant], 'min-h-8 px-3 py-1 leading-5', className)} />
}

export function IconButton({ tone = 'quiet', variant = toneVariants[tone], type = 'button', label, className, ...props }: ButtonProps & { label: string }) {
  return <button {...props} type={type} aria-label={label} title={props.title ?? label} className={classes(button, variants[variant], 'size-8 p-0', className)} />
}

export function Input({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return <input {...props} className={classes(field, className)} />
}

export function Textarea({ className, ...props }: ComponentPropsWithoutRef<'textarea'>) {
  return <textarea {...props} className={classes(field, 'resize-y', className)} />
}

export function Select({ className, ...props }: ComponentPropsWithoutRef<'select'>) {
  return <select {...props} className={classes(field, className)} />
}

export function Checkbox({ children, className, ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'children'> & { children?: ReactNode }) {
  return <label className={classes('inline-flex cursor-pointer items-center gap-2 text-sm has-disabled:cursor-default', className)}>
    <span className="relative inline-flex size-4 shrink-0">
      <input {...props} type="checkbox" className={'peer m-0 size-4 cursor-inherit appearance-none rounded-sm border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] checked:border-[var(--tb-accent)] checked:bg-[var(--tb-accent)] indeterminate:border-[var(--tb-accent)] indeterminate:bg-[var(--tb-accent)] disabled:opacity-55 forced-colors:appearance-auto ' + focus} />
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
        className="pointer-events-none absolute inset-0 hidden size-4 text-white peer-checked:block peer-indeterminate:hidden peer-disabled:opacity-55 forced-colors:invisible">
        <path d="m4 8 2.5 2.5L12 5" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
        className="pointer-events-none absolute inset-0 hidden size-4 text-white peer-indeterminate:block peer-disabled:opacity-55 forced-colors:invisible">
        <path d="M4.5 8h7" />
      </svg>
    </span>
    {children}
  </label>
}

const badgeTones = {
  muted: 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]',
  accent: 'bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]',
  warning: 'bg-[var(--tb-warning-surface)] text-[var(--tb-warning)]',
  danger: 'bg-[var(--tb-danger-surface)] text-[var(--tb-danger)]',
  success: 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]',
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: keyof typeof badgeTones }) {
  return <span className={classes('inline-flex items-center rounded-[var(--tb-radius-sm)] px-2 py-0.5 text-xs font-semibold tabular-nums', badgeTones[tone])}>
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
    <div role="tablist" aria-label={label} className="inline-flex w-fit max-w-full flex-wrap gap-0.5 rounded-[var(--tb-radius)] bg-[var(--tb-surface-2)] p-1">
      {items.map((tab, index) => {
        const selected = tab === active
        return <button key={tab.id} id={uid + '-tab-' + tab.id} type="button" role="tab" aria-selected={selected}
          aria-controls={selected ? uid + '-content-' + tab.id : undefined} tabIndex={selected ? 0 : -1}
          className={classes('min-h-7 cursor-pointer rounded-[var(--tb-radius-sm)] border-0 px-3 py-1 font-[inherit] text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none', focus,
            selected ? 'bg-[var(--tb-surface)] text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
          onClick={() => onChange(tab.id)} onKeyDown={event => move(event, index)}>{tab.label}</button>
      })}
    </div>
    {active && <div key={active.id} role="tabpanel" tabIndex={0} className={focus} id={uid + '-content-' + active.id}
      aria-labelledby={uid + '-tab-' + active.id}>{active.content}</div>}
  </>
}

type DialogSize = 'sm' | 'md' | 'lg'
const dialogWidths: Record<DialogSize, string> = {
  sm: 'w-[min(26rem,calc(100vw-2rem))]',
  md: 'w-[min(34rem,calc(100vw-2rem))]',
  lg: 'w-[min(46rem,calc(100vw-2rem))]',
}

export function Dialog({ open, title, children, onClose, onBlurLock, size = 'md' }: {
  open: boolean; title: string; children: ReactNode; onClose: () => void; onBlurLock?: (value: boolean) => void; size?: DialogSize
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const blurLock = useRef(onBlurLock)
  const titleId = useId()
  useLayoutEffect(() => { blurLock.current = onBlurLock }, [onBlurLock])
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    const setBlurLock = blurLock.current
    dialog.showModal()
    setBlurLock?.(true)
    return () => { dialog.close(); setBlurLock?.(false) }
  }, [open])
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      const dialog = event.currentTarget
      if (event.target !== dialog) return
      const { left, right, top, bottom } = dialog.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
    }}
    className={classes('box-border m-auto max-w-none overflow-hidden rounded-[var(--tb-radius-lg)] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] p-0 text-[var(--tb-text)] shadow-[var(--tb-shadow-lg)] backdrop:bg-[var(--tb-overlay)]', dialogWidths[size])}>
    <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
      <header className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-2.5">
        <h2 id={titleId} className="m-0 min-w-0 font-[family-name:var(--tb-display)] text-base font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">{title}</h2>
        <IconButton label="关闭" onClick={onClose}><CloseIcon /></IconButton>
      </header>
      <div className="min-h-0 max-h-[min(78vh,680px)] overflow-y-auto px-5 py-4">{children}</div>
    </div>
  </dialog>
}

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel, onConfirm, onClose, onBlurLock, size }: {
  open: boolean; title: string; description: string; confirmLabel: string; cancelLabel: string
  onConfirm: () => void; onClose: () => void; onBlurLock?: (value: boolean) => void; size?: DialogSize
}) {
  return <Dialog {...{ open, title, onClose, onBlurLock, size }}>
    <p className="m-0 text-sm leading-relaxed text-[var(--tb-muted)]">{description}</p>
    <div className="mt-5 flex flex-wrap justify-end gap-2">
      <Button onClick={onClose}>{cancelLabel}</Button><Button variant="danger" onClick={onConfirm}>{confirmLabel}</Button>
    </div>
  </Dialog>
}

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return <div className="grid min-w-0 justify-items-start gap-3 rounded-[var(--tb-radius)] bg-[var(--tb-surface-2)] px-5 py-6">
    {icon && <div aria-hidden="true" className="grid size-10 place-items-center rounded-[var(--tb-radius)] bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]">{icon}</div>}
    <h2 className="m-0 font-[family-name:var(--tb-display)] text-lg leading-tight font-semibold tracking-[-0.015em]">{title}</h2>
    {description && <p className="m-0 max-w-[46ch] text-sm leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{description}</p>}
    {action}
  </div>
}

export function ToastHost({ messages, dismiss, dismissLabel }: {
  messages: readonly { id: number; text: string }[]; dismiss: (id: number) => void; dismissLabel: string
}) {
  return <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-3 bottom-3 z-30 grid justify-items-end gap-2">
    {messages.map(({ id, text }) => <div key={id} className="pointer-events-auto flex w-fit max-w-[min(100%,24rem)] items-center gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] py-1.5 pr-1.5 pl-3 text-sm shadow-[var(--tb-shadow-lg)]">
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span><IconButton label={dismissLabel} onClick={() => dismiss(id)}><CloseIcon /></IconButton>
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
