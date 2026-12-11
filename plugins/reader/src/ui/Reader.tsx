import { useCallback, useEffect, useRef, useState } from 'react'
import { Library } from '../shared/library'
import { article, openDocument } from '../shared/document'
import { jsonBytes, MAX_BYTES } from '../shared/types'
import type { Config, Document, Platform, Settings } from '../shared/types'
import Reading from './Reading'
import styles from './reader.module.css'

export function Reader({ platform }: { platform: Platform }) {
  const [lib, setLib] = useState<Library>(),
    [, refresh] = useState(0)
  const [screen, setScreen] = useState<'shelf' | 'read' | 'link' | 'settings'>('shelf')
  const [doc, setDoc] = useState<Document>(),
    [current, setCurrent] = useState('')
  const [settings, setSettings] = useState<Settings>({ provider: 'local' }),
    [link, setLink] = useState(''),
    [draft, setDraft] = useState<Awaited<ReturnType<typeof article>>>()
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(false),
    revision = useCallback(() => refresh((n) => n + 1), [])
  const act = async (work: () => Promise<void>) => {
    if (active.current) return
    active.current = true
    setBusy(true)
    setMessage('')
    try {
      await work()
      revision()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      active.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    let live = true
    Library.load(platform)
      .then(async (l) => {
        const config = await platform.config()
        if (live) {
          setLib(l)
          setSettings(config)
          if (config.provider !== 'local')
            l.sync()
              .then(() => {
                if (live) revision()
              })
              .catch((e) => {
                if (live) setMessage(String(e.message))
              })
        }
      })
      .catch((e) => setMessage(String(e.message)))
    return () => {
      live = false
    }
  }, [platform, revision])
  useEffect(() => {
    if (!lib || settings.provider === 'local') return
    const reconnect = () => {
      if (!active.current)
        void lib
          .sync()
          .then(revision)
          .catch((e) => setMessage(e.message))
    }
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [lib, settings.provider, revision])
  const pendingSync = useRef<ReturnType<typeof setTimeout>>(undefined)
  const scheduleSync = () => {
    if (!lib || settings.provider === 'local') return
    clearTimeout(pendingSync.current)
    pendingSync.current = setTimeout(() => {
      void lib
        .sync()
        .then(revision)
        .catch((e) => setMessage('已保存到本机。同步失败，请在书架重试。' + e.message))
    }, 3000)
  }
  useEffect(() => () => clearTimeout(pendingSync.current), [])
  const note = (error: unknown) => setMessage(error instanceof Error ? error.message : String(error))
  const sync = async () => {
    await lib!.sync()
    setMessage('书架和阅读位置已同步')
  }
  const open = async (id: string) => {
    const book = lib!.state.books[id]!
    const content = await openDocument(book.kind, await lib!.open(id), book.title)
    await lib!.prefs({ last: id })
    setDoc(content)
    setCurrent(id)
    setScreen('read')
  }
  const ingest = async (file?: File) => {
    if (!file || !lib) return
    if (file.size > MAX_BYTES) throw Error('请选择 24 MB 以内的文件')
    const ext = file.name.split('.').at(-1)?.toLowerCase()
    if (ext !== 'epub' && ext !== 'txt') throw Error('请选择 EPUB 或 TXT 文件')
    const data = new Uint8Array(await file.arrayBuffer()),
      content = await openDocument(ext, data, file.name.replace(/\.[^.]+$/, ''))
    const id = await lib.add(ext, content.title, data)
    await lib.prefs({ last: id })
    setMessage('已保存到书架')
    scheduleSync()
    setScreen('shelf')
  }
  const field = (key: keyof Settings, value: string) => setSettings((s) => ({ ...s, [key]: value }))
  if (!lib)
    return (
      <div className={styles.reader} role="status">
        {message || '正在打开书架…'}
      </div>
    )
  const books = Object.values(lib.state.books).sort((a, b) => b.stamp - a.stamp),
    last = lib.state.last && lib.state.books[lib.state.last]
  return (
    <div
      className={styles.reader}
      aria-busy={busy}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void act(() => ingest(e.dataTransfer.files[0]))
      }}
    >
      {screen === 'shelf' && (
        <section className={styles.shelf}>
          <h1 className={styles.title}>我的书架</h1>
          <div className={styles.row}>
            <button className={styles.primary} disabled={busy} onClick={() => input.current?.click()}>
              导入书籍
            </button>
            <input
              ref={input}
              hidden
              type="file"
              accept=".epub,.txt,application/epub+zip,text/plain"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                void act(() => ingest(file))
              }}
            />
            <button
              disabled={busy}
              onClick={() => {
                setMessage('')
                setScreen('link')
              }}
            >
              粘贴链接
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setSettings(await platform.config())
                  setScreen('settings')
                })
              }
            >
              同步设置
            </button>
            {settings.provider !== 'local' && (
              <button disabled={busy} onClick={() => void act(sync)}>
                同步书架
              </button>
            )}
          </div>
          {last && (
            <h2>
              <button onClick={() => void act(() => open(last.id))}>继续阅读《{last.title}》</button>
            </h2>
          )}
          {!books.length && <p className={styles.meta}>从 EPUB、TXT 或一篇文章开始阅读。</p>}
          {books.map((book) => (
            <button
              disabled={busy}
              key={book.id}
              className={styles.book}
              onClick={() => void act(() => open(book.id))}
            >
              <strong>{book.title}</strong>
              <span className={styles.meta}>
                {book.kind === 'article' ? '网页文章' : book.kind.toUpperCase()}　
                {lib.state.cached.includes(book.id) ? '可离线阅读' : '点击下载'}
                {book.position && `　段落 ${book.position.paragraph + 1}`}
              </span>
            </button>
          ))}
        </section>
      )}
      {screen === 'read' && doc && (
        <Reading
          doc={doc}
          source={lib.state.books[current]!.source}
          initial={lib.state.books[current]!.position}
          font={lib.state.font}
          width={lib.state.width}
          move={(p) =>
            void lib
              .move(current, p)
              .then(() => {
                revision()
                scheduleSync()
              })
              .catch(note)
          }
          prefs={(font, width) => void lib.prefs({ font, width }).then(revision).catch(note)}
          close={() => {
            setScreen('shelf')
            if (settings.provider !== 'local') void act(sync)
          }}
        />
      )}
      {screen === 'settings' && (
        <section className={styles.panel}>
          <h1 className={styles.title}>同步设置</h1>
          <label>
            书库同步源
            <select
              value={settings.provider}
              onChange={(e) => field('provider', e.target.value as Config['provider'])}
            >
              <option value="local">仅本机</option>
              <option value="dav">WebDAV</option>
              <option value="drive">Google Drive</option>
            </select>
          </label>
          {settings.provider === 'dav' && (
            <>
              <label>
                WebDAV 集合地址
                <input
                  type="url"
                  value={settings.endpoint || ''}
                  placeholder="https://…"
                  onChange={(e) => field('endpoint', e.target.value)}
                />
              </label>
              <label>
                用户名
                <input value={settings.username || ''} onChange={(e) => field('username', e.target.value)} />
              </label>
              <label>
                应用密码
                <input
                  type="password"
                  autoComplete="off"
                  value={settings.password || ''}
                  placeholder="使用已保存的密码"
                  onChange={(e) => field('password', e.target.value)}
                />
              </label>
            </>
          )}
          {settings.provider !== 'local' && (
            <p>连接后会合并所选远端与本机书架。两端请选择同一同步源和账号。</p>
          )}
          <div className={styles.row}>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await platform.configure(settings)
                  setSettings(await platform.config())
                  if (settings.provider !== 'local') await sync()
                  setScreen('shelf')
                })
              }
            >
              {settings.provider === 'drive' ? '授权并连接' : '保存设置'}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setSettings(await platform.config())
                  setScreen('shelf')
                })
              }
            >
              返回
            </button>
          </div>
        </section>
      )}
      {screen === 'link' && (
        <section className={styles.panel}>
          <h1 className={styles.title}>收藏文章</h1>
          <label>
            文章链接
            <input
              type="url"
              value={link}
              onChange={(e) => {
                setLink(e.target.value)
                setDraft(undefined)
              }}
            />
          </label>
          <div className={styles.row}>
            <button
              disabled={busy || !link}
              onClick={() =>
                void act(async () => {
                  setDraft(undefined)
                  setDraft(await article(platform, link))
                })
              }
            >
              {draft ? '重新提取' : '提取正文'}
            </button>
            <button disabled={busy} onClick={() => setScreen('shelf')}>
              返回
            </button>
          </div>
          {draft && (
            <>
              <label>
                确认标题
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </label>
              <p className={styles.meta}>{draft.source}</p>
              {draft.missing > 0 && <p>有 {draft.missing} 张图片未能下载。可重新提取，或先保存现有正文。</p>}
              <p>{draft.blocks.find((b) => b.tag === 'p')?.text.slice(0, 150)}</p>
              <button
                className={styles.primary}
                disabled={busy || !draft.title.trim()}
                onClick={() =>
                  void act(async () => {
                    await lib.add('article', draft.title.trim(), jsonBytes(draft), draft.source)
                    setDraft(undefined)
                    setLink('')
                    setScreen('shelf')
                    setMessage('文章已保存，可离线阅读')
                      scheduleSync()
                  })
                }
              >
                保存文章
              </button>
            </>
          )}
        </section>
      )}
      {(message || busy) && (
        <p role="status" className={styles.notice}>
          {busy ? '正在处理…' : message}
        </p>
      )}
    </div>
  )
}
