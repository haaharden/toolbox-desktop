import { createContext, useContext, useLayoutEffect, useReducer, useState } from 'react'
import { Button } from '@toolbox/ui'
import { errorText } from './shared'

type Revision<T> = { value: T; stamp: number }
type Save<T> = (patch: Partial<T>) => Promise<Revision<T>>

// Entries live only inside this plugin instance. A quick return to the same
// date/topic rejoins the outstanding write, including a failed draft.
export const WritingSession = createContext<Map<string, object> | null>(null)

class Draft<T extends object> {
  dirty: Partial<T> = {}
  sending: Partial<T> | null = null
  pending?: Promise<boolean>
  timer?: ReturnType<typeof setTimeout>
  composing = false
  error = ''
  render?: () => void
  validate?: (value: T) => string

  constructor(readonly key: string, readonly session: Map<string, object> | null,
    public source: Revision<T>, public save: Save<T>) {}

  get value(): T { return { ...this.source.value, ...this.sending, ...this.dirty } }

  schedule = () => {
    clearTimeout(this.timer)
    if (!this.composing && Object.keys(this.dirty).length) {
      this.timer = setTimeout(() => { void this.flush() }, 400)
    }
  }

  change = (patch: Partial<T>, debounce = true) => {
    this.session?.set(this.key, this)
    this.dirty = { ...this.dirty, ...patch }
    this.render?.()
    if (debounce) this.schedule()
  }

  flush = async (): Promise<boolean> => {
    clearTimeout(this.timer)
    if (this.composing) return false
    if (this.pending) {
      if (!await this.pending) return false
      return this.flush()
    }
    const patch = this.dirty
    const keys = Object.keys(patch) as (keyof T)[]
    if (!keys.length) return true
    const invalid = this.validate?.(this.value)
    if (invalid) {
      this.error = invalid
      this.render?.()
      return false
    }
    this.dirty = {}
    this.sending = patch
    const run = async () => {
      try {
        if (keys.some(key => patch[key] !== this.source.value[key])) {
          const saved = await this.save(patch)
          if (saved.stamp >= this.source.stamp) this.source = saved
          else if (keys.some(key => saved.value[key] !== this.source.value[key])) {
            throw Error('同步时内容已变化，草稿已保留')
          }
        }
        this.error = ''
        return true
      } catch (reason) {
        const changed = Object.keys(this.dirty).length > 0
        this.dirty = { ...patch, ...this.dirty }
        if (!changed) this.error = errorText(reason)
        return changed
      } finally {
        this.sending = null
        if (!Object.keys(this.dirty).length) this.session?.delete(this.key)
        this.render?.()
      }
    }
    this.pending = run()
    const ok = await this.pending
    this.pending = undefined
    // A failed patch stays available for explicit retry. Never spin on it.
    return ok && Object.keys(this.dirty).length ? this.flush() : ok
  }

  composition = {
    onCompositionStart: () => { this.composing = true; clearTimeout(this.timer) },
    onCompositionEnd: () => { this.composing = false; this.schedule() },
  }
}

export function useWritingDraft<T extends Record<string, string | number | boolean | null>>(key: string, source: Revision<T>, save: Save<T>, validate?: (value: T) => string) {
  const session = useContext(WritingSession)
  const [draft] = useState(() => (session?.get(key) as Draft<T> | undefined) ?? new Draft(key, session, source, save))
  const [, render] = useReducer(n => n + 1, 0)
  useLayoutEffect(() => {
    draft.render = render
    return () => {
      draft.render = undefined
      draft.composing = false
      if (!draft.error || draft.pending) void draft.flush()
      else clearTimeout(draft.timer)
    }
  }, [draft])
  useLayoutEffect(() => {
    draft.save = save
    draft.validate = validate
    // A synced draft can change beneath a newer pin/rename without moving the topic clock.
    const previous = draft.source
    if (source.stamp > previous.stamp || (source.stamp === previous.stamp
      && Object.keys(source.value).some(name => source.value[name] !== previous.value[name]))) {
      draft.source = source
      render()
    }
  })
  return draft
}

export function WritingStatus({ draft }: { draft: { error: string; flush: () => Promise<boolean> } }) {
  if (!draft.error) return null
  return <div data-writing-error className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] text-[var(--tb-danger)]">
    <span role="alert">尚未保存，{draft.error}</span>
    <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void draft.flush() }}>重试</Button>
  </div>
}
