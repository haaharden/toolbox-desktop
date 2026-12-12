import { useState } from 'react'
import type { Book, Config, Settings } from '../shared/types'
import { sourceName } from '../shared/details'
import { Icon, reason, Sheet } from './Elements'
import s from './reader.module.css'

export const providers = { local: '仅本机', drive: 'Google Drive', dav: 'WebDAV' }
export function SyncSheet({
  config,
  close,
  save,
  info,
  recover,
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
  sync(): void
  busy: boolean
  error: string
}) {
  const [draft, setDraft] = useState<Settings>(config)
  const provider = draft.provider
  const same =
    provider === config.provider &&
    (provider !== 'dav' ||
      (draft.endpoint === config.endpoint &&
        (draft.username || '') === (config.username || '') &&
        !draft.password))
  const connected = same && provider !== 'local'
  return (
    <Sheet title="书架同步" close={close}>
      <div className={s.choice} aria-label="同步方式">
        {(['local', 'drive', 'dav'] as const).map((key) => (
          <button
            key={key}
            aria-pressed={provider === key}
            disabled={busy}
            onClick={() => setDraft({ ...draft, provider: key })}
          >
            {providers[key]}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (busy) return
          if (provider === 'drive') save({ provider })
          else if (connected) sync()
          else save(draft)
        }}
      >
        {provider === 'dav' && (
          <>
            <label className={s.field}>
              WebDAV 地址
              <input
                type="url"
                disabled={busy}
                required
                autoComplete="off"
                placeholder="https://…"
                value={draft.endpoint || ''}
                onChange={(e) => setDraft({ ...draft, endpoint: e.target.value.trim() })}
              />
            </label>
            <div className={s.pair}>
              <label className={s.field}>
                用户名
                <input
                  disabled={busy}
                  autoComplete="off"
                  value={draft.username || ''}
                  onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                />
              </label>
              <label className={s.field}>
                应用密码
                <input
                  type="password"
                  disabled={busy}
                  autoComplete="off"
                  value={draft.password || ''}
                  placeholder={
                    config.provider === 'dav' &&
                    draft.username === config.username &&
                    config.endpoint === draft.endpoint
                      ? '保留已保存的密码'
                      : ''
                  }
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                />
              </label>
            </div>
          </>
        )}
        <p className={s.sub}>
          {provider === 'local'
            ? same
              ? '书籍和阅读位置保存在这台设备上。'
              : '断开后仍可阅读已下载的内容，云端书库会保留。'
            : connected
              ? info
              : '连接后会合并两边的书架和阅读位置。书籍在打开时下载。'}
        </p>
        {connected && recover && (
          <details>
            <summary>找回已从本机删除的内容</summary>
            <p className={s.sub}>重新显示当前云端书库中保留的所有书目和进度。打开时再下载正文。</p>
            <button type="button" disabled={busy} onClick={recover}>从云端找回全部</button>
          </details>
        )}
        {error && provider === (target ?? config.provider) && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.actions}>
          {provider === 'drive' ? (
            <button className={s.primary} disabled={busy}>前往全局云同步</button>
          ) :           same && provider === 'local' ? (
            <button type="button" onClick={close}>
              完成
            </button>
          ) : (
            <button className={s.primary} disabled={busy}>
              {busy
                ? '正在同步…'
                : connected
                  ? error
                    ? '重试'
                    : '立即同步'
                  : provider === 'dav'
                      ? '连接并同步'
                      : '断开同步'}
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}
export function ManageSheet({
  book,
  close,
  archive,
  remove,
  rename,
  archived,
  cached,
  download,
}: {
  book: Book
  close(): void
  archive(): Promise<void>
  remove(): Promise<void>
  rename(title: string): Promise<void>
  archived: boolean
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
    <Sheet title={book.kind === 'article' ? '文章详情' : '书籍详情'} close={close}>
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
          {archived && <button type="button" onClick={() => void archive().catch((e) => setError(reason(e)))}>移回书架</button>}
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
