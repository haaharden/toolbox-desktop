import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog, Textarea } from '@toolbox/ui'
import { readingVersion } from '../model'
import type { Plan, ReadingRevision, Thought } from '../model'
import { Icon } from './icons'
import { dividers, EditorDialog, errorText, Field, formText, localDateTime, muted } from './shared'
import type { Call } from './shared'

function renderInlineMarkdown(line: string): ReactNode[] {
  const parts: ReactNode[] = []
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) parts.push(line.slice(lastIndex, match.index))
    const token = match[0]
    if (token.startsWith('**')) {
      parts.push(<strong key={key++} className="font-semibold text-[var(--tb-text)]">{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`')) {
      parts.push(<code key={key++} className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[12.5px] text-[var(--tb-text)]">{token.slice(1, -1)}</code>)
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < line.length) parts.push(line.slice(lastIndex))
  return parts
}

export function MarkdownPreview({ content }: { content: string }) {
  const lines = content.split(/\r?\n/)
  if (!content.trim()) return null
  return <div data-reading-preview className="grid min-w-0 grid-cols-1 gap-2 text-[15.5px] leading-[1.9] text-[var(--tb-text)] [overflow-wrap:anywhere]">
    {lines.map((line, index) => {
      const trimmed = line.trim()
      if (!trimmed) return <div key={index} className="h-2" />
      if (trimmed.startsWith('### ')) return <h3 key={index} className="m-0 pt-2 first:pt-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(4))}</h3>
      if (trimmed.startsWith('## ')) return <h2 key={index} className="m-0 pt-3 first:pt-0 font-[family-name:var(--tb-display)] text-[18px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(3))}</h2>
      if (trimmed.startsWith('# ')) return <h1 key={index} className="m-0 pt-3 first:pt-0 font-[family-name:var(--tb-display)] text-[21px] font-semibold tracking-[-0.015em] text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(2))}</h1>
      if (trimmed.startsWith('> ')) return <blockquote key={index} className="m-0 border-0 border-l-2 border-solid border-[var(--tb-warm)]/50 pl-3.5 text-[var(--tb-muted)]">{renderInlineMarkdown(trimmed.slice(2))}</blockquote>
      if (/^[-*]\s+/.test(trimmed)) return <div key={index} className="flex min-w-0 items-start gap-2.5 pl-1"><span aria-hidden="true" className="mt-[10px] size-1.5 shrink-0 rounded-full bg-[var(--tb-warm)]/80" /><span className="min-w-0 flex-1">{renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</span></div>
      return <p key={index} className="m-0 whitespace-pre-wrap">{renderInlineMarkdown(line)}</p>
    })}
  </div>
}

const headings = {
  thought: { summary: '结论', detail: '理由', next: '还没想定的事' },
  plan: { summary: '目标', detail: '最近进展', next: '下一步' },
}

export function readingSource(row: ReadingRevision) {
  if (row.restoreOf === '@original') return '原文'
  if (row.restoreOf) return '从历史恢复'
  return row.id.startsWith('local-') ? '手动整理' : 'Dot 整理'
}

type Controls = { item: Plan | Thought; kind: keyof typeof headings; call: Call; query?: string }

export function ReadingControls({ item, kind, call, query = '' }: Controls) {
  // Capture both the text and the expected version when opening a dialog.
  // A sync while the dialog is open must never retarget an edit or a restore.
  const [dialog, setDialog] = useState<{ mode: 'edit' | 'history'; original: Plan | Thought }>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const close = () => { if (!pending) { setDialog(undefined); setError('') } }
  const original = dialog?.original
  const revisions = original?.readings ?? []
  const current = revisions[0]
  const hasSummary = item.readings?.[0]?.summary
  const labels = headings[kind]
  const save = (form: FormData, initial: FormData) => {
    const summary = formText(form, 'summary'), detail = formText(form, 'detail'), next = formText(form, 'next')
    if (!original || (summary === formText(initial, 'summary') && detail === formText(initial, 'detail') && next === formText(initial, 'next'))) {
      return Promise.resolve()
    }
    return call('editReading', { kind, id: original.id, expected: readingVersion(original), summary, detail, next }, 'inline')
  }
  async function restore(revision: string) {
    if (!original || pending) return
    setPending(true)
    setError('')
    try {
      await call('restoreReading', { kind, id: original.id, expected: readingVersion(original), revision }, 'inline')
      setDialog(undefined)
    } catch (reason) { setError(errorText(reason)) }
    finally { setPending(false) }
  }
  const fields = ['summary', 'detail', 'next'] as const
  return <>
    <Button data-reading-edit tone="quiet" className="!min-h-7 !px-2 !text-[13px]" onClick={() => setDialog({ mode: 'edit', original: item })}>
      <Icon name="edit" className="size-3.5" />{hasSummary ? '校正' : '整理'}
    </Button>
    {!!item.readings?.length && <Button data-reading-history tone="quiet" className="!min-h-7 !px-2 !text-[13px]"
      onClick={() => setDialog({ mode: 'history', original: item })}>
      <Icon name="clock" className="size-3.5" />历史
    </Button>}
    {dialog?.mode === 'edit' && <EditorDialog title={kind === 'thought' ? '整理思考' : '整理规划'} close={close} save={save}>
      {fields.map(key => <Field key={key} label={labels[key]}>
        <Textarea name={key} autoFocus={key === 'summary'} required={key === 'summary'} autoGrow rows={key === 'detail' ? 5 : 2}
          maxHeight={key === 'detail' ? 340 : 160} maxLength={key === 'detail' ? 12000 : 1000} defaultValue={current?.[key] ?? ''} />
      </Field>)}
      <p className={muted}>保留原文，旧版可在历史中恢复。</p>
    </EditorDialog>}
    {dialog?.mode === 'history' && <Dialog open title="整理历史" onClose={close}
      footer={<div className="grid gap-2">
        {error && <p role="alert" className="m-0 text-[13px] text-[var(--tb-danger)]">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {current?.restoreOf !== '@original' && <Button data-reading-original tone="quiet" disabled={pending} onClick={() => restore('@original')}>恢复原文显示</Button>}
          <Button className="ml-auto" disabled={pending} onClick={close}>关闭</Button>
        </div>
      </div>}>
      <div className={dividers}>
        {revisions.map((row, index) => <details key={row.id} className="group py-3 [overflow-wrap:anywhere]"
          open={!!query && fields.some(key => row[key].toLowerCase().includes(query))}>
          <summary className="cursor-pointer list-none">
            <span className={'flex items-center gap-2 ' + muted}>
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
              {readingSource(row)} · {localDateTime.format(row.at)}
              {!index && <strong className="text-[var(--tb-warm)]">当前</strong>}
            </span>
            {row.summary && <span className="mt-1 ml-6 line-clamp-2 text-[15px] leading-6 group-open:hidden">{row.summary}</span>}
          </summary>
          <div className="mt-3 ml-6 grid min-w-0 grid-cols-1 gap-3">
            {fields.map(key => row[key] && <section key={key}>
              <h3 className={muted}>{labels[key]}</h3>
              <MarkdownPreview content={row[key]} />
            </section>)}
            {!row.summary && <span className={muted}>按原文显示</span>}
            {!!index && <Button data-reading-restore className="justify-self-start" disabled={pending}
              onClick={() => restore(row.restoreOf === '@original' ? '@original' : row.id)}>恢复此版</Button>}
          </div>
        </details>)}
      </div>
    </Dialog>}
  </>
}
