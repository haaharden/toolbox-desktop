import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@toolbox/ui'
import { errorText } from './shared'

const quiet = '!min-h-7 !gap-1 !px-2 !text-[12px]'
type SavePhase = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
type Revision<T> = { value: T; stamp: number }

// Keep pending and in-flight edits over the last confirmed snapshot.
export function useWritingDraft<T extends object>(source: Revision<T>, save: (patch: Partial<T>) => Promise<Revision<T> | undefined>, validate?: (value: T) => string) {
  const [value, setValue] = useState(source.value)
  const [phase, setPhase] = useState<SavePhase>('idle')
  const [error, setError] = useState('')
  const sourceRef = useRef(source)
  const dirty = useRef<Partial<T>>({})
  const inflight = useRef<Partial<T> | null>(null)
  const inflightPromise = useRef<Promise<void> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(false)
  const saver = useRef(save)
  saver.current = save
  const validator = useRef(validate)
  validator.current = validate
  const updateValue = useCallback(() => {
    if (mounted.current) setValue({ ...sourceRef.current.value, ...inflight.current, ...dirty.current })
  }, [])

  const flush = useCallback(async function flush(): Promise<void> {
    clearTimeout(timer.current)
    timer.current = undefined
    if (inflightPromise.current) {
      await inflightPromise.current
      if (Object.keys(dirty.current).length === 0) return
    }
    if (inflight.current || Object.keys(dirty.current).length === 0) return
    const patch = dirty.current
    if ((Object.keys(patch) as (keyof T)[]).every(key => patch[key] === sourceRef.current.value[key])) {
      dirty.current = {}
      if (mounted.current) { setPhase('idle'); setError(''); updateValue() }
      return
    }
    const validation = validator.current?.({ ...sourceRef.current.value, ...patch })
    if (validation) {
      if (mounted.current) { setError(validation); setPhase('dirty') }
      return
    }
    dirty.current = {}
    inflight.current = patch
    if (mounted.current) { setPhase('saving'); setError('') }
    const run = (async () => {
      try {
        const saved = await saver.current(patch)
        if (saved && saved.stamp >= sourceRef.current.stamp) sourceRef.current = saved
      } catch (reason) {
        dirty.current = { ...patch, ...dirty.current }
        inflight.current = null
        if (mounted.current) { setError(errorText(reason)); setPhase('error') }
        return
      }
      inflight.current = null
      updateValue()
      if (!Object.keys(dirty.current).length && mounted.current) setPhase('saved')
    })()
    inflightPromise.current = run
    await run
    if (inflightPromise.current === run) inflightPromise.current = null
    if (Object.keys(dirty.current).length) {
      await flush()
    }
  }, [updateValue])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void flush() }
  }, [flush])
  useEffect(() => {
    if (source.stamp <= sourceRef.current.stamp) return
    sourceRef.current = source
    updateValue()
  }, [source, updateValue])

  function change(patch: Partial<T>, debounce = true) {
    dirty.current = { ...dirty.current, ...patch }
    updateValue()
    setPhase('dirty')
    setError('')
    if (debounce) {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { void flush() }, 400)
    }
  }
  return { value, phase, error, change, flush }
}

export function WritingStatus({ phase, error, flush }: { phase: SavePhase; error: string; flush: () => Promise<void> }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <span role="status" className={'inline-flex items-center gap-1.5 text-[12px] ' + (error ? 'text-[var(--tb-danger)]' : phase === 'saved' ? 'text-[var(--tb-success)]' : 'text-[var(--tb-muted)]')}>
      {!error && <span aria-hidden="true" className={'size-1.5 rounded-full ' + (phase === 'saved' ? 'bg-[var(--tb-success)]' : phase === 'saving' || phase === 'dirty' ? 'bg-[var(--tb-warm)]' : 'bg-[var(--tb-subtle)]/60')} />}
      {error || (phase === 'dirty' ? '编辑中' : phase === 'saving' ? '保存中…' : phase === 'saved' ? '已保存' : '自动保存')}
    </span>
    {phase === 'error' && <Button tone="quiet" className={quiet} onClick={() => { void flush() }}>重试</Button>}
  </div>
}
