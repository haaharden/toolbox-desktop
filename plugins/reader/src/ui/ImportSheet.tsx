import { useEffect, useRef, useState } from 'react'
import { article, openDocument, publicUrl } from '../shared/document'
import { bookPreview } from '../shared/preview'
import { artwork, excerpt, sourceName } from '../shared/details'
import { hash, jsonBytes, MAX_BYTES } from '../shared/types'
import type { Book, Document } from '../shared/types'
import type { Library } from '../shared/library'
import { Cover, Icon, reason, Sheet } from './Elements'
import s from './reader.module.css'

type Saved = { book: Book; duplicate: boolean; doc?: Document }
type Props = {
  lib: Library
  file?: File
  link: string
  setLink(link: string): void
  pick(): void
  drop(file: File): void
  close(): void
  added(book: Book, doc?: Document): void
  open(id: string): void
  edit(id: string): void
  setLocked(value: boolean): void
}
export default function ImportSheet({
  lib,
  file,
  link,
  setLink,
  pick,
  drop,
  close,
  added,
  open,
  edit,
  setLocked,
}: Props) {
  const [inbox,setInbox]=useState('')
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof article>>>()
  const [saved, setSaved] = useState<Saved>()
  const [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [saving, setSaving] = useState(false)
  const active = useRef<AbortController | null>(null)
  const findSource = (url: string) =>
    Object.values(lib.state.books).find((book) => book.kind === 'article' && book.source === url)
  async function run(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const task = new AbortController()
    active.current = task
    setError('')
    setStatus(label)
    try {
      await work(task.signal)
    } catch (e) {
      if (!task.signal.aborted) setError(reason(e))
    } finally {
      if (active.current === task) {
        active.current = null
        setStatus('')
        setSaving(false)
        setLocked(false)
      }
    }
  }
  function stop() {
    active.current?.abort()
    active.current = null
    setStatus('')
  }
  async function store(
    kind: Book['kind'],
    title: string,
    data: Uint8Array<ArrayBuffer>,
    doc: Document,
    source = '',
  ) {
    setSaving(true)
    setLocked(true)
    setStatus('正在保存…')
    const duplicate = !!lib.state.books[await hash(data)]
    const id = await lib.add(kind, title, data, source)
    const book = lib.state.books[id]!
    added(book, doc)
    setSaved({ book, doc, duplicate })
    if (source) setLink('')
  }
  function ingest(input: File) {
    void run('正在读取书籍…', async (signal) => {
      if (input.size > MAX_BYTES) throw Error('请选择 24 MB 以内的书籍')
      const kind = input.name.split('.').at(-1)?.toLowerCase()
      if (kind !== 'txt' && kind !== 'epub' && kind !== 'md') throw Error('请选择 EPUB、TXT 或 Markdown 文件')
      const data = new Uint8Array(await input.arrayBuffer())
      signal.throwIfAborted()
      const title = input.name.replace(/\.[^.]+$/, '').trim() || input.name
      const doc = await openDocument(kind, data, title).catch((e) => {
        if (kind === 'epub' && !/[\u4e00-\u9fff]/.test(String(e)))
          throw Error('无法读取 EPUB，请检查文件是否完整或受保护。')
        throw e
      })
      signal.throwIfAborted()
      await store(kind, doc.title, data, doc)
    })
  }
  useEffect(() => {
    if (file) ingest(file)
    else if (!lib.platform.mobile) document.getElementById('reader-url')?.focus()
    return () => active.current?.abort()
  }, [file])
  function extract() {
    void run('正在提取正文…', async (signal) => {
      const url = publicUrl(link)
      const previous = findSource(url)
      if (previous) {
        setSaved({ book: previous, duplicate: true })
        return
      }
      const next = await article(lib.platform, url, signal, (message) => {
        if (!signal.aborted) setStatus(message)
      })
      signal.throwIfAborted()
      const existing = findSource(next.source)
      if (existing) {
        setSaved({ book: existing, duplicate: true, doc: next })
        return
      }
      setDraft({ ...next, title: draft?.title ?? next.title })
    })
  }
  const preview: Document | undefined = saved?.doc || draft
  const current =
    saved?.book || (draft && { title: draft.title, source: draft.source, kind: 'article' as const, id: '0' })
  const image = preview && artwork(preview, current?.kind === 'article')
  const summary = preview && (current?.kind === 'article' ? excerpt(preview) : bookPreview(preview))
  const title = saved
    ? saved.duplicate
      ? '已在书架'
      : '已加入书架'
    : file
      ? '导入书籍'
      : draft
        ? '确认文章'
        : '添加到书架'
  const form = (
    <form
      className={s.linkForm}
      onSubmit={(e) => {
        e.preventDefault()
        extract()
      }}
    >
      <label htmlFor="reader-url">
        <Icon name="link" />
        粘贴文章链接
      </label>
      <div className={s.line}>
        <input
          id="reader-url"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://…"
          value={link}
          disabled={!!status}
          onChange={(e) => {
            setLink(e.target.value)
            setError('')
          }}
        />
        <button className={s.primary} disabled={!link.trim() || !!status}>
          {error ? '重试' : '提取正文'}
        </button>
      </div>
    </form>
  )
  return (
    <Sheet title={title} busy={saving} close={close}>
      {!file && !draft && !saved && (
        <>
          <button
            className={s.filePath}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files[0]
              if (f && !status) drop(f)
            }}
            disabled={!!status}
            onClick={pick}
          >
            <Icon name="book" size={28} />
            <span>
              导入书籍<small>EPUB、TXT、Markdown{lib.platform.mobile ? '' : '，也可以直接拖到书架'}</small>
            </span>
            <Icon name="next" />
          </button>
          {lib.platform.delivery && <button onClick={()=>void lib.platform.delivery!().catch(e=>setError(reason(e)))}>启用并打开本机投递目录</button>}
          {lib.platform.inbox && <details><summary>Drive 文字收件</summary>
            <p>开启后将读取私人表格中的完整文章，合并到当前账号书架。只向可信工具提供链接。</p>
            <button onClick={()=>void lib.platform.inbox!(true).then(setInbox).catch(e=>setError(reason(e)))}>开启并获取链接</button>
            <button onClick={()=>void lib.platform.inbox!(false).then(setInbox).catch(e=>setError(reason(e)))}>关闭收件</button>
            {inbox && <input readOnly value={'https://docs.google.com/spreadsheets/d/'+inbox+'/edit'} onFocus={e=>e.target.select()}/>}
          </details>}
          {form}
        </>
      )}
      {file && !saved && <p className={s.sub}>{file.name}</p>}
      {current && (
        <>
          <div className={s.preview}>
            <Cover book={current} details={{ image }} />
            <div>
              <h3>{current.title}</h3>
              <p className={s.sub}>
                {sourceName(current.source) || preview?.author || current.kind.toUpperCase()}
              </p>
              {summary && <p className={s.summary}>{summary}</p>}
            </div>
          </div>
          {saved?.duplicate && <p className={s.sub}>已保留原来的标题和阅读位置。</p>}
          {!saved && draft && (
            <label className={s.field}>
              文章标题
              <input
                value={draft.title}
                maxLength={300}
                disabled={!!status}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
          )}
          {!saved && !!draft?.missing && (
            <div className={s.notice}>
              <span>{draft.missing} 张配图未保存，可以先读正文。</span>
              <button disabled={!!status} onClick={extract}>
                重新提取
              </button>
            </div>
          )}
        </>
      )}
      {status && (
        <div className={s.notice} role="status">
          <span>{status}</span>
          {!saving && <button onClick={file ? close : stop}>取消</button>}
        </div>
      )}
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {file && error && (
        <div className={s.actions}>
          <button onClick={pick}>重新选择</button>
          <button className={s.primary} onClick={() => ingest(file)}>
            重试
          </button>
        </div>
      )}
      {saved ? (
        <div className={s.actions}>
          <button onClick={() => edit(saved.book.id)}>修改标题</button>
          <button className={s.primary} onClick={() => open(saved.book.id)}>
            {saved.book.position ? '继续阅读' : '开始阅读'}
          </button>
        </div>
      ) : (
        draft && (
          <div className={s.actions}>
            <button
              disabled={!!status}
              onClick={() => {
                setDraft(undefined)
                setError('')
              }}
            >
              修改链接
            </button>
            <button
              className={s.primary}
              disabled={!!status || !draft.title.trim()}
              onClick={() =>
                void run('正在保存…', async () => {
                  const previous = findSource(draft.source)
                  if (previous) {
                    setSaved({ book: previous, duplicate: true, doc: draft })
                    return
                  }
                  const title = draft.title.trim()
                  await store('article', title, jsonBytes({ ...draft, title }), draft, draft.source)
                })
              }
            >
              保存文章
            </button>
          </div>
        )
      )}
    </Sheet>
  )
}
