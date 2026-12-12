import { useCallback, useEffect, useRef, useState } from 'react'
import { Library } from '../shared/library'
import { openDocument } from '../shared/document'
import { chapterAt, describe, localDetails, progress, sourceName } from '../shared/details'
import { bytes64, hash } from '../shared/types'
import type { Book, Config, Details, Document, Platform, Settings } from '../shared/types'
import Reading from './Reading'
import ImportSheet from './ImportSheet'
import { ManageSheet, providers, SyncSheet } from './Settings'
import { Cover, Icon, reason } from './Elements'
import s from './reader.module.css'

type Panel =
  | { name: 'add'; file?: File; generation: number }
  | { name: 'sync' }
  | { name: 'manage'; id: string }
type Filter = '全部' | '书籍' | '文章' | '归档'
export function Reader({ platform }: { platform: Platform }) {
  const [lib, setLib] = useState<Library>(),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    Library.load(platform)
      .then((l) => {
        if (live) setLib(l)
      })
      .catch((e) => {
        if (live) setError(reason(e))
      })
    return () => {
      live = false
    }
  }, [platform, retry])
  return (
    <div className={s.reader} data-mobile={platform.mobile}>
      {lib ? (
        <Shelf lib={lib} />
      ) : (
        <div className={s.empty} role="status">
          {error || '正在打开书架…'}
          {error && (
            <button
              onClick={() => {
                setError('')
                setRetry((n) => n + 1)
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function Shelf({ lib }: { lib: Library }) {
  const { state, platform } = lib
  const [, refresh] = useState(0),
    revision = useCallback(() => refresh((n) => n + 1), [])
  const [reading, setReading] = useState<{ book: Book; doc: Document }>(),
    [panel, setPanel] = useState<Panel>()
  const [info, setInfo] = useState<Record<string, Details>>({})
  const [filter, setFilter] = useState<Filter>('全部'),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState('')
  const [link, setLink] = useState(''),
    [drag, setDrag] = useState(false),
    [locked, setLocked] = useState(false)
  const [loading, setLoading] = useState(''),
    [failed, setFailed] = useState<{ id: string; message: string }>(),
    [error, setError] = useState('')
  const [syncTarget, setSyncTarget] = useState<Config['provider']>()
  const [config, setConfig] = useState<Config>({ provider: 'local' }),
    [syncError, setSyncError] = useState(''),
    [busy, setBusy] = useState(false)
  const syncing = useRef(false),
    pending = useRef<ReturnType<typeof setTimeout>>(undefined),
    again = useRef(false)
  const input = useRef<HTMLInputElement>(null),
    box = useRef<HTMLInputElement>(null)
  const sync = useCallback(
    async (draft?: Settings) => {
      if (syncing.current) {
        again.current = true
        return
      }
      clearTimeout(pending.current)
      syncing.current = true
      setBusy(true)
      setSyncError('')
      setSyncTarget(draft?.provider)
      try {
        if (draft) await platform.configure(draft)
        if (draft?.provider === 'drive') return
        const actual = await platform.config()
        setConfig(actual)
        setSyncTarget(actual.provider)
        if (actual.provider !== 'local') {
          do {
            again.current = false
            await lib.sync()
            revision()
          } while (again.current)
        }
      } catch (e) {
        setSyncError(reason(e))
      } finally {
        syncing.current = false
        setBusy(false)
      }
    },
    [lib, platform, revision],
  )
  function schedule() {
    if (config.provider === 'local') return
    clearTimeout(pending.current)
    pending.current = setTimeout(() => void sync(), 2500)
  }
  useEffect(() => {
    const reconnect = () => void sync()
    reconnect()
    window.addEventListener('online', reconnect)
    return () => {
      clearTimeout(pending.current)
      window.removeEventListener('online', reconnect)
    }
  }, [sync])
  function remember(book: Book, doc: Document) {
    void describe(platform, book, doc, lib).then((d) => {
      if (state.books[book.id]) setInfo((old) => ({ ...old, [book.id]: d }))
    })
  }
  useEffect(() => {
    let live = true
    // Upgrade only already-downloaded books, serially, without pulling remote content.
    async function index() {
      const ids = [...state.cached].reverse()
      if (state.last) ids.unshift(state.last)
      for (const id of new Set(ids)) {
        if (!live) break
        const book = state.books[id]
        if (!book || !state.cached.includes(id)) continue
        let detail = await localDetails(platform, id)
        if (!detail && live) {
          await new Promise((resolve) => setTimeout(resolve, 70))
          if (!live) break
          try {
            const data = await platform.read('b-' + id)
            if (!data || !live) continue
            const bytes = bytes64(data)
            if ((await hash(bytes)) !== id) continue
            detail = await describe(platform, book, await openDocument(book.kind, bytes, book.title), lib)
          } catch {
            continue
          }
        }
        if (live && detail && state.books[id]) setInfo((old) => ({ ...old, [id]: detail }))
      }
    }
    void index()
    return () => {
      live = false
    }
  }, [platform, state])
  const close = () => {
    if (!locked) setPanel(undefined)
  }
  const pick = () => {
    if (!loading) input.current?.click()
  }
  const manage = (id: string) => setPanel({ name: 'manage', id })
  const generation = useRef(0)
  const add = (file?: File) => setPanel({ name: 'add', file, generation: ++generation.current })
  const reset = () => {
    setQuery('')
    setSearch(false)
    setFilter('全部')
  }
  const handlesBack = !!panel || search || filter !== '全部'
  useEffect(() => {
    platform.showSwitcher?.(!reading && !panel)
  }, [platform, reading, panel])
  useEffect(() => {
    if (!reading) platform.backEnabled?.(handlesBack)
  }, [platform, reading, handlesBack])
  useEffect(() => {
    if (reading) return
    function back() {
      if (panel) close()
      else reset()
    }
    function key(e: KeyboardEvent) {
      if (panel || loading) return
      if (e.key === 'Escape') back()
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'o') {
          e.preventDefault()
          pick()
        }
        if (e.key === 'f') {
          e.preventDefault()
          setSearch(true)
          box.current?.focus()
        }
        if (e.key === 'l') {
          e.preventDefault()
          add()
        }
      }
    }
    function paste(e: ClipboardEvent) {
      if (panel || loading || e.target instanceof HTMLInputElement) return
      const value = e.clipboardData?.getData('text/plain').trim()
      if (value && /^https?:\/\//i.test(value)) {
        e.preventDefault()
        setLink(value)
        add()
      }
    }
    window.addEventListener('readerback', back)
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('readerback', back)
      window.removeEventListener('keydown', key)
      window.removeEventListener('paste', paste)
    }
  })
  async function open(id: string, download = false) {
    if (loading) return
    setPanel(undefined)
    setLoading(id)
    setFailed(undefined)
    setError('')
    try {
      const book = state.books[id]!
      const doc = await openDocument(book.kind, await lib.open(id), book.title)
      doc.title = state.books[id]!.title
      if (!info[id] || (book.kind !== 'article' && info[id]?.opening === undefined)) remember(book, doc)
      if (!download) {
        await lib.prefs({ last: id })
        setReading({ book: state.books[id]!, doc })
      }
    } catch (e) {
      setFailed({ id, message: reason(e) })
    } finally {
      setLoading('')
    }
  }
  const archived = new Set(state.archived),
    cached = new Set(state.cached)
  const all = Object.values(state.books).sort((a, b) => b.stamp - a.stamp)
  const recent = state.last && state.books[state.last]
  const active = all.filter((b) => !archived.has(b.id))
  const resume =
    filter === '全部' &&
    !query &&
    ((recent && !archived.has(recent.id) && recent) ||
      active.find((b) => b.position) ||
      (active.length === 1 && active[0]))
  const visible = all.filter(
    (b) =>
      (filter === '归档') === archived.has(b.id) &&
      (filter === '全部' || filter === '归档' || (filter === '文章') === (b.kind === 'article')) &&
      [b.title, info[b.id]?.author, sourceName(b.source), info[b.id]?.excerpt].some((t) =>
        t?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
  )
  if (state.sort === 'title') visible.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
  if (state.sort === 'progress')
    visible.sort((a, b) => (progress(b, info[b.id]) ?? -1) - (progress(a, info[a.id]) ?? -1))
  const rest = visible.filter((b) => !resume || b.id !== resume.id)
  const books = rest.filter((b) => b.kind !== 'article'),
    articles = rest.filter((b) => b.kind === 'article')
  const managed = panel?.name === 'manage' && state.books[panel.id]
  const status = busy
    ? '正在同步…'
    : syncError
      ? '同步未完成'
      : config.provider === 'local'
        ? '仅本机'
        : state.synced
          ? '已同步 ' +
            new Date(state.synced).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
          : providers[config.provider]
  const note = (e: unknown) => setError(reason(e))
  function item(book: Book, lead = false) {
    const { id, title, kind, position } = book,
      detail = info[id],
      onDisk = cached.has(id),
      web = kind === 'article'
    const percent = progress(book, detail),
      chapter = position && detail?.toc[chapterAt(detail.toc, position.paragraph)]?.label
    const label = web ? sourceName(book.source) : detail?.author
    const subtitle = position ? chapter || '第 ' + (position.paragraph + 1) + ' 段' : detail?.opening
    const stateText = loading === id ? (onDisk ? '正在打开…' : '正在下载…') : onDisk ? '可离线' : '点击下载'
    return (
      <div key={id} className={lead ? s.resume : web ? s.post : s.volume}>
        <button
          className={s.entry}
          disabled={!!loading}
          aria-label={(lead ? (position ? '继续阅读' : '打开') : '阅读') + '《' + title + '》'}
          onClick={() => void open(id)}
        >
          <Cover book={book} details={detail} />
          <span className={s.copy}>
            {lead && (
              <span className={s.kicker}>
                <Icon name="book" size={17} />
                {position ? '继续阅读' : recent && recent.id === id ? '最近打开' : '开始阅读'}
              </span>
            )}
            <strong title={title}>{title}</strong>
            {label && <span className={s.byline}>{label}</span>}
            {web && detail?.excerpt && !lead && <span className={s.summary}>{detail.excerpt}</span>}
            {lead && web && (!chapter || chapter === title) && detail?.excerpt ? (
              <span className={s.summary}>{detail.excerpt}</span>
            ) : (
              lead && subtitle && <span className={s.chapter}>{subtitle}</span>
            )}
            <span className={s.meta}>
              {!web && (lead || !label) && <span>{kind.toUpperCase()}</span>}
              {percent != null ? (
                <span>{percent}%</span>
              ) : position ? (
                <span>第 {position.paragraph + 1} 段</span>
              ) : null}
              <span data-cloud={!onDisk}>
                <Icon size={14} name={onDisk ? 'check' : 'download'} />
                {stateText}
              </span>
            </span>
            {lead && percent != null && <progress value={percent} max="100" aria-label="阅读进度" />}
          </span>
          {lead && (
            <span className={s.go}>
              <Icon name="next" />
            </span>
          )}
        </button>
        <button
          className={s.more}
          aria-label={'管理《' + title + '》'}
          disabled={!!loading}
          onClick={() => manage(id)}
        >
          <Icon name="more" />
        </button>
        {failed?.id === id && (
          <div role="alert" className={s.notice}>
            {failed.message}
            <button onClick={() => void open(id)}>重试</button>
            {!onDisk && <button onClick={() => setPanel({ name: 'sync' })}>同步设置</button>}
          </div>
        )}
      </div>
    )
  }
  const start = (
    <div className={s.start}>
      <button className={s.primary} onClick={pick}>
        <Icon name="book" />
        导入书籍
      </button>
      <button className={s.soft} disabled={!!loading} onClick={() => add()}>
        <Icon name="link" />
        粘贴链接
      </button>
    </div>
  )
  return (
    <>
      <section
        className={s.shelf}
        hidden={!!reading}
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault()
          if (!panel && !loading) setDrag(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const file = e.dataTransfer.files[0]
          if (file && !panel && !loading) add(file)
        }}
      >
        <input
          hidden
          type="file"
          ref={input}
          accept=".epub,.txt,application/epub+zip,text/plain"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) add(file)
          }}
        />
        <div className={s.inner}>
          <header className={s.header}>
            {platform.mobile && <span className={s.switchSpace} aria-hidden="true" />}
            <h1>书架</h1>
            {!!all.length && (
              <button
                aria-label="搜索"
                aria-pressed={search}
                onClick={() => {
                  setSearch(!search)
                  setQuery('')
                }}
              >
                <Icon name="search" />
              </button>
            )}
            <button
              aria-label="同步设置"
              disabled={!!loading}
              title={status}
              data-issue={!!syncError}
              onClick={() => setPanel({ name: 'sync' })}
            >
              <Icon name={busy ? 'sync' : 'cloud'} />
              <span>{status}</span>
            </button>
            {!!all.length && (
              <button
                className={s.primary}
                aria-label="添加到书架"
                disabled={!!loading}
                onClick={() => add()}
              >
                <Icon name="add" />
                <span>添加</span>
              </button>
            )}
          </header>
          {search && (
            <div className={s.line}>
              <input
                ref={box}
                autoFocus
                type="search"
                aria-label="搜索书架"
                placeholder="书名、作者或文章来源"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button onClick={reset}>取消</button>
            </div>
          )}
          {error && (
            <p role="alert" className={s.error}>
              {error}
            </p>
          )}
          {!all.length ? (
            <div className={s.empty}>
              <div className={s.spines} aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <h2>把想读的放在这里</h2>
              <p className={s.sub}>
                {platform.mobile
                  ? '从手机选择 EPUB、TXT，或收藏网页文章。'
                  : '拖入 EPUB、TXT 文件，或粘贴文章链接。'}
              </p>
              {start}
              {config.provider === 'local' && (
                <button onClick={() => setPanel({ name: 'sync' })}>
                  从云端同步书架
                  <Icon name="next" size={16} />
                </button>
              )}
            </div>
          ) : (
            <>
              {resume && item(resume, true)}
              {(all.length > 1 || archived.size > 0 || filter !== '全部') && (
                <div className={s.tabs}>
                  {(['全部', '书籍', '文章', '归档'] as const).map(
                    (f) =>
                      (f !== '归档' || archived.size > 0) && (
                        <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                          {f}
                        </button>
                      ),
                  )}
                  <label title="排序">
                    <Icon name="sort" size={18} />
                    <select
                      aria-label="排序"
                      value={state.sort || 'recent'}
                      onChange={(e) =>
                        void lib
                          .prefs({ sort: e.target.value as typeof state.sort })
                          .then(revision)
                          .catch(note)
                      }
                    >
                      <option value="recent">最近更新</option>
                      <option value="title">按标题</option>
                      <option value="progress">按进度</option>
                    </select>
                  </label>
                </div>
              )}
              <div className={s.collection} data-mixed={!!books.length && !!articles.length}>
                {!!books.length && <div className={s.volumes}>{books.map((b) => item(b))}</div>}
                {!!articles.length && <div className={s.posts}>{articles.map((b) => item(b))}</div>}
              </div>
              {!rest.length && (
                <div className={s.alone}>
                  {!visible.length && (
                    <>
                      <p>
                        {query
                          ? '没有找到匹配的内容'
                          : filter === '全部'
                            ? '所有内容都已归档'
                            : '这里还没有' + filter}
                      </p>
                      {filter === '全部' && !query ? (
                        <button onClick={() => setFilter('归档')}>查看归档</button>
                      ) : (
                        <button onClick={reset}>查看全部</button>
                      )}
                    </>
                  )}
                  {!query && start}
                </div>
              )}
            </>
          )}
        </div>
      </section>
      {panel?.name === 'add' && (
        <ImportSheet
          key={panel.generation}
          lib={lib}
          file={panel.file}
          link={link}
          setLink={setLink}
          pick={pick}
          drop={add}
          close={close}
          setLocked={setLocked}
          added={(book, doc) => {
            if (doc) remember(book, doc)
            reset()
            revision()
            schedule()
          }}
          open={(id) => void open(id)}
          edit={manage}
        />
      )}
      {panel?.name === 'sync' && (
        <SyncSheet
          key={config.connection || config.provider}
          target={syncTarget}
          config={config}
          info={status}
          recover={state.removed?.length ? () => {
            void lib.allowCloudCopies().then(() => sync()).catch(e => setSyncError(reason(e)))
          } : undefined}
          save={(draft) => void sync(draft)}
          sync={() => void sync()}
          error={syncError}
          busy={busy}
          close={close}
        />
      )}
      {managed && (
        <ManageSheet
          book={managed}
          archived={archived.has(managed.id)}
          cached={cached.has(managed.id)}
          download={() => void open(managed.id, true)}
          close={close}
          rename={async (title) => {
            await lib.rename(managed.id, title)
            schedule()
            close()
          }}
          remove={async () => {
            setLocked(true)
            try {
              await lib.remove(managed.id)
              setInfo(old => { const next = { ...old }; delete next[managed.id]; return next })
              setFailed(undefined)
              reset()
              setPanel(undefined)
            } finally {
              setLocked(false)
            }
          }}
          archive={async () => {
            archived.delete(managed.id)
            await lib.prefs({ archived: [...archived] })
            if (!archived.size) reset()
            close()
          }}
        />
      )}
      {reading && (
        <Reading
          {...reading}
          platform={platform}
          appearance={state}
          error={error}
          move={(position) => void lib.move(reading.book.id, position).then(schedule).catch(note)}
          prefs={(values) => void lib.prefs(values).then(revision).catch(note)}
          close={() => {
            setReading(undefined)
            if (config.provider !== 'local') void sync()
          }}
        />
      )}
    </>
  )
}
