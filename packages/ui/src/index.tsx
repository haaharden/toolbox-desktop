import { Component, useId, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ComponentPropsWithRef, ComponentPropsWithoutRef, KeyboardEvent, ReactNode } from 'react'

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-accent)]'
const field = 'box-border min-w-0 w-full rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2 font-[inherit] text-sm text-[var(--tb-text)] placeholder:text-[var(--tb-muted)] disabled:opacity-55 ' + focus

export function PluginTopBar({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return <div className="flex min-w-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--tb-border)] px-4 py-3">
    <h2 className="m-0 truncate text-sm font-semibold">{title}</h2>
    {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
  </div>
}

export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div className={classes('rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4', className)} {...props} />
}

type Tone = 'primary' | 'neutral' | 'quiet' | 'danger'
const tones: Record<Tone, string> = {
  primary: 'border-transparent bg-[var(--tb-accent)] text-[var(--tb-accent-fg)] hover:brightness-95',
  neutral: 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-text)] hover:bg-[var(--tb-surface-2)]',
  quiet: 'border-transparent bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]',
  danger: 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-danger)] hover:border-[var(--tb-danger)]',
}
const button = 'box-border inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-solid font-[inherit] text-sm font-semibold disabled:cursor-default disabled:opacity-55 ' + focus

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }

export function Button({ tone = 'neutral', type = 'button', className, ...props }: ButtonProps) {
  return <button {...props} type={type} className={classes(button, tones[tone], 'min-h-8 px-3 py-1.5', className)} />
}

export function IconButton({ tone = 'quiet', type = 'button', label, className, ...props }: ButtonProps & { label: string }) {
  return <button {...props} type={type} aria-label={label} title={props.title ?? label} className={classes(button, tones[tone], 'size-8 p-0', className)} />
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
  return <label className={classes('inline-flex cursor-pointer items-center gap-2 text-sm', className)}>
    <input {...props} type="checkbox" className={'m-0 size-4 cursor-pointer accent-[var(--tb-accent)] ' + focus} />
    {children}
  </label>
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'accent' | 'warning' }) {
  return <span className={classes('inline-flex rounded-full px-2 py-0.5 text-xs font-semibold',
    tone === 'accent' ? 'bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]'
      : tone === 'warning' ? 'bg-[var(--tb-surface-2)] text-[var(--tb-warning)]' : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]')}>
    {children}
  </span>
}

export function Tabs({ label, items, value, onChange }: {
  label: string; items: { id: string; label: ReactNode; content: ReactNode }[]; value: string; onChange: (id: string) => void
}) {
  const uid = useId()
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    const next = items[nextIndex]
    if (!next) return
    onChange(next.id)
    event.currentTarget.parentElement?.querySelectorAll('button')[nextIndex]?.focus()
  }
  return <>
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-[var(--tb-radius)] bg-[var(--tb-surface-2)] p-1">
      {items.map((tab, index) => <Button key={tab.id} id={uid + '-tab-' + tab.id} role="tab" aria-selected={value === tab.id}
        aria-controls={uid + '-content-' + tab.id} tabIndex={value === tab.id ? 0 : -1}
        tone={tab.id === value ? 'neutral' : 'quiet'} onClick={() => onChange(tab.id)} onKeyDown={event => move(event, index)}>{tab.label}</Button>)}
    </div>
    {items.map(tab => <div key={tab.id} role="tabpanel" tabIndex={value === tab.id ? 0 : -1} hidden={value !== tab.id}
      className={focus} id={uid + '-content-' + tab.id} aria-labelledby={uid + '-tab-' + tab.id}>{tab.content}</div>)}
  </>
}

export function Dialog({ open, title, children, onClose, onBlurLock }: {
  open: boolean; title: string; children: ReactNode; onClose: () => void; onBlurLock?: (value: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    dialog.showModal()
    onBlurLock?.(true)
    return () => { dialog.close(); onBlurLock?.(false) }
  }, [open, onBlurLock])
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}
    className="box-border w-full max-w-[min(26rem,calc(100%_-_2rem))] rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-5 text-[var(--tb-text)] shadow-xl backdrop:bg-[var(--tb-overlay)]">
    <h2 id={titleId} className="m-0 mb-3 text-base font-semibold">{title}</h2>
    {children}
  </dialog>
}

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel, onConfirm, onClose, onBlurLock }: {
  open: boolean; title: string; description: string; confirmLabel: string; cancelLabel: string
  onConfirm: () => void; onClose: () => void; onBlurLock?: (value: boolean) => void
}) {
  return <Dialog {...{ open, title, onClose, onBlurLock }}>
    <p className="m-0 text-sm leading-relaxed text-[var(--tb-muted)]">{description}</p>
    <div className="mt-5 flex justify-end gap-2">
      <Button onClick={onClose}>{cancelLabel}</Button><Button tone="danger" onClick={onConfirm}>{confirmLabel}</Button>
    </div>
  </Dialog>
}

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return <div className="grid justify-items-start gap-3">
    {icon && <div aria-hidden="true" className="grid size-10 place-items-center rounded-[var(--tb-radius)] bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]">{icon}</div>}
    <h2 className="m-0 text-lg leading-tight font-semibold tracking-tight">{title}</h2>
    {description && <p className="m-0 max-w-72 text-sm leading-relaxed text-[var(--tb-muted)]">{description}</p>}
    {action}
  </div>
}

export function ToastHost({ messages, dismiss, dismissLabel }: {
  messages: readonly { id: number; text: string }[]; dismiss: (id: number) => void; dismissLabel: string
}) {
  return <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-3 bottom-3 z-30 grid justify-items-end gap-2">
    {messages.map(({ id, text }) => <div key={id} className="pointer-events-auto flex max-w-96 items-center gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] py-1 pr-1 pl-3 text-sm shadow-lg">
      <span className="min-w-0 break-all">{text}</span><IconButton label={dismissLabel} onClick={() => dismiss(id)}><span aria-hidden="true">×</span></IconButton>
    </div>)}
  </div>
}

export class ErrorBoundary extends Component<{ children: ReactNode; fallback: (error: Error) => ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) } }
  render() { return this.state.error ? this.props.fallback(this.state.error) : this.props.children }
}
