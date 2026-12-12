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
          if (connected) sync()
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
        {error && provider === (target ?? config.provider) && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.actions}>
          {connected && provider === 'drive' && (
            <button type="button" disabled={busy} onClick={() => save(draft)}>
              重新授权
            </button>
          )}
          {same && provider === 'local' ? (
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
                  : provider === 'drive'
                    ? '授权并连接'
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
  rename,
  archived,
  cached,
  download,
}: {
  book: Book
  close(): void
  archive(): Promise<void>
  rename(title: string): Promise<void>
  archived: boolean
  cached: boolean
  download(): void
}) {
  const [title, setTitle] = useState(book.title),
    [error, setError] = useState('')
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
          <button type="button" onClick={() => void archive().catch((e) => setError(reason(e)))}>
            {archived ? '移回书架' : '在本机归档'}
          </button>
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
