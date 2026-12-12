import { useState } from 'react'
import type { Book, Config, Settings } from '../shared/types'
import { sourceName } from '../shared/details'
import { Icon, reason, Sheet } from './Elements'
import s from './reader.module.css'

export const providers = { local:'仅本机', drive:'Google Drive' }
export function SyncSheet({
  config,
  close,
  save,
  info,
  recover, recoverArchive,
  sync,
  busy,
  error,
  target,
}: {
  target?: Config['provider']
  config: Config
  close(): void
  save(s: Settings): void
  info: string
  recover?: () => void
  recoverArchive?: () => void
  sync(): void
  busy: boolean
  error: string
}) {
  return <Sheet title="书架同步" close={close} busy={busy}>
    <p>{info}</p>
    <p className={s.sub}>书目与进度随阅读分组同步。书籍按需下载，删除本机副本后可在这里找回。</p>
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={s.actions}>
      <button onClick={()=>save({provider:'drive'})}>全局云同步</button>
      {config.managed && <button disabled={busy} onClick={sync}>立即同步</button>}
      {recoverArchive && <button disabled={busy} onClick={recoverArchive}>找回旧归档</button>}
      {config.managed && recover && <button disabled={busy} onClick={recover}>找回云端副本</button>}
    </div>
  </Sheet>
}
export function ManageSheet({
  book,
  close,
  classify,
  remove,
  rename,
  cached,
  download,
}: {
  book: Book
  close(): void
  classify(category:NonNullable<Book['category']>):Promise<void>
  remove(): Promise<void>
  rename(title: string): Promise<void>
  cached: boolean
  download(): void
}) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [title, setTitle] = useState(book.title),
    [error, setError] = useState('')
  if (confirming) return (
    <Sheet title="从本机删除？" close={() => setConfirming(false)} busy={deleting}>
      <p>将删除《{book.title}》的本机书目、阅读位置{cached ? '和离线副本' : ''}。尚未上传的内容会丢失。</p>
      <p className={s.sub}>原文件、其他设备、备份和云端内容不变。重新导入，或在书架同步中找回云端已有的内容。</p>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <button autoFocus disabled={deleting} onClick={() => setConfirming(false)}>取消</button>
        <button className={s.danger} disabled={deleting} onClick={() => {
          setDeleting(true)
          void remove().catch(e => { setError(reason(e)); setDeleting(false) })
        }}>{deleting ? '正在删除…' : '确认删除'}</button>
      </div>
    </Sheet>
  )
  return (
    <Sheet title={(book.category ?? (book.kind==='article'?'文章':'书籍'))+'详情'} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void rename(title).catch((e) => setError(reason(e)))
        }}
      >
        <label className={s.field}>
          标题
          <input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={s.field}>分类
          <select value={book.category ?? (book.kind==='article'?'文章':'书籍')} onChange={e=>void classify(e.target.value as NonNullable<Book['category']>).catch(x=>setError(reason(x)))}>
            <option>书籍</option><option>小说</option><option>文章</option>
          </select>
        </label>
        <p className={s.sub}>
          {sourceName(book.source) || book.kind.toUpperCase()}　{cached ? '可离线阅读' : '未下载'}
        </p>
        {book.source && (
          <details>
            <summary>原文链接</summary>
            <p className={s.sub}>{book.source}</p>
          </details>
        )}
        <div className={s.actions}>
          <button className={s.danger} type="button" onClick={() => { setError(''); setConfirming(true) }}>从本机删除</button>
          <details><summary>版本 {book.edition ?? 1}</summary><p style={{userSelect:'text',overflowWrap:'anywhere'}}>{book.documentId ?? book.id}</p></details>
          {!cached && (
            <button type="button" onClick={download}>
              <Icon name="download" />
              下载
            </button>
          )}
          <button className={s.primary} disabled={!title.trim() || title.trim() === book.title}>
            保存标题
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
    </Sheet>
  )
}
