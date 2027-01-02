import { useCallback, useEffect, useState } from 'react'
import { BlockNoteView } from '@blocknote/ariakit'
import {
  FilePanel,
  FilePanelController,
  SuggestionMenuController,
  UploadTab,
  getDefaultReactSlashMenuItems,
} from '@blocknote/react'
import type { DefaultReactSuggestionItem, FilePanelProps } from '@blocknote/react'
import { filterSuggestionItems } from '@blocknote/core/extensions'
import type { BlockNoteEditor } from '@blocknote/core'
import { openGlobalLightbox } from './lightbox'

export interface NoteSearchItem {
  id: string
  title: string
  path?: string
  preview?: string
}

export interface NotePreviewData {
  title: string
  path?: string
  excerpt?: string
  updated?: string
}

export interface EditorViewProps {
  editor: BlockNoteEditor<any, any, any>
  editable: boolean
  onChange: () => void
  onSelectionChange: () => void
  onOpenNote?: (noteId: string, opts: { split?: boolean; newTab?: boolean }) => void
  onCreateNote?: (title: string) => NoteSearchItem | null
  onSearchNotes?: (query: string) => NoteSearchItem[]
  onGetNotePreview?: (noteId: string) => NotePreviewData | null
  onClickTag?: (tag: string) => void
  onOpenImagePicker: () => void
  portalRoot: HTMLElement
}

function getDocumentTheme(): 'light' | 'dark' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

// Offline-only FilePanel: hides external URL embed tab so users only pick local images.
function OfflineFilePanel(props: FilePanelProps) {
  const [loading, setLoading] = useState(false)
  return (
    <FilePanel
      {...props}
      defaultOpenTab="upload"
      tabs={[
        {
          name: '本地图片',
          tabPanel: <UploadTab {...props} setLoading={setLoading} />,
        },
      ]}
      data-loading={loading ? 'true' : undefined}
    />
  )
}

export function ToolboxBlockNoteView(props: EditorViewProps) {
  const {
    editor,
    editable,
    onChange,
    onSelectionChange,
    onOpenNote,
    onCreateNote,
    onSearchNotes,
    onGetNotePreview,
    onClickTag,
    onOpenImagePicker,
    portalRoot,
  } = props

  const [theme, setTheme] = useState<'light' | 'dark'>(getDocumentTheme)
  const [previewCard, setPreviewCard] = useState<{
    data: NotePreviewData
    left: number
    top: number
  } | null>(null)

  useEffect(() => {
    const syncTheme = () => setTheme(getDocumentTheme())
    syncTheme()
    const obs = new MutationObserver(syncTheme)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])

  // Handle wikilink click/hover preview, #tag click, and double-click image lightbox.
  useEffect(() => {
    const host = portalRoot
    let hoverTimer: number | undefined
    let hideTimer: number | undefined

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      const wl = target.closest<HTMLElement>('a[data-note-id]')
      if (wl && host.contains(wl)) {
        e.preventDefault()
        e.stopPropagation()
        setPreviewCard(null)
        const noteId = wl.getAttribute('data-note-id')
        if (noteId) {
          onOpenNote?.(noteId, { split: e.ctrlKey || e.metaKey || e.altKey, newTab: e.shiftKey })
        }
        return
      }
      const tg = target.closest<HTMLElement>('span[data-tag]')
      if (tg && host.contains(tg)) {
        e.preventDefault()
        e.stopPropagation()
        const tag = tg.getAttribute('data-tag')
        if (tag) onClickTag?.(tag)
        return
      }
      // In read-only mode, single-click image opens lightbox
      if (!editable) {
        const img = target.closest<HTMLImageElement>('[data-content-type="image"] img')
        if (img && host.contains(img)) {
          e.preventDefault()
          e.stopPropagation()
          const caption = img.closest('[data-content-type="image"]')?.querySelector('.bn-file-caption')?.textContent || ''
          openGlobalLightbox(img.src, img.alt || '', caption)
        }
      }
    }

    const onDblClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      const img = target?.closest<HTMLImageElement>('[data-content-type="image"] img')
      if (!img || !host.contains(img)) return
      e.preventDefault()
      e.stopPropagation()
      const caption = img.closest('[data-content-type="image"]')?.querySelector('.bn-file-caption')?.textContent || ''
      openGlobalLightbox(img.src, img.alt || '', caption)
    }

    const onMouseOver = (e: MouseEvent) => {
      if (!onGetNotePreview) return
      const target = e.target as HTMLElement | null
      const wl = target?.closest<HTMLElement>('a[data-note-id]')
      if (!wl || !host.contains(wl)) return
      clearTimeout(hideTimer)
      clearTimeout(hoverTimer)
      const noteId = wl.getAttribute('data-note-id') || ''
      hoverTimer = window.setTimeout(() => {
        const data = onGetNotePreview(noteId)
        if (!data) return
        const rect = wl.getBoundingClientRect()
        const rootRect = host.getBoundingClientRect()
        const left = Math.max(0, Math.min(rect.left - rootRect.left, Math.max(0, rootRect.width - 280)))
        const top = rect.bottom - rootRect.top + 6
        setPreviewCard({ data, left, top })
      }, 260)
    }

    const onMouseOut = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target?.closest('a[data-note-id]')) return
      clearTimeout(hoverTimer)
      hideTimer = window.setTimeout(() => setPreviewCard(null), 200)
    }

    host.addEventListener('click', onClick)
    host.addEventListener('dblclick', onDblClick)
    host.addEventListener('mouseover', onMouseOver)
    host.addEventListener('mouseout', onMouseOut)
    return () => {
      clearTimeout(hoverTimer)
      clearTimeout(hideTimer)
      host.removeEventListener('click', onClick)
      host.removeEventListener('dblclick', onDblClick)
      host.removeEventListener('mouseover', onMouseOver)
      host.removeEventListener('mouseout', onMouseOut)
    }
  }, [portalRoot, editable, onOpenNote, onGetNotePreview, onClickTag])

  const getSlashItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> => {
      const base = getDefaultReactSlashMenuItems(editor)
      const custom: DefaultReactSuggestionItem[] = [
        {
          title: '提示块',
          subtext: '高亮说明、注意或警告信息',
          aliases: ['callout', 'tip', 'note', '提示', '说明', '警告'],
          group: '基础块',
          onItemClick: () => {
            const cur = editor.getTextCursorPosition().block
            editor.updateBlock(cur, { type: 'callout', props: { kind: 'tip', title: '' } })
          },
        },
        {
          title: '本地图片',
          subtext: '从电脑选择图片插入',
          aliases: ['image', 'img', 'pic', '图片', '插图', '照片'],
          group: '媒体',
          onItemClick: () => onOpenImagePicker(),
        },
      ]
      if (onSearchNotes) {
        custom.push({
          title: '双向链接',
          subtext: '输入 [[ 关联到其他笔记',
          aliases: ['link', 'wiki', '双链', '笔记', '引用'],
          group: '知识网络',
          onItemClick: () => {
            editor.insertInlineContent('[[')
          },
        })
      }
      return filterSuggestionItems([...base, ...custom], query)
    },
    [editor, onOpenImagePicker, onSearchNotes],
  )

  const getWikiItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> => {
      const q = (query || '').trim()
      const found = (onSearchNotes?.(q) || []).slice(0, 8)
      const items: DefaultReactSuggestionItem[] = found.map(note => ({
        title: note.title,
        subtext: note.path || note.preview || '未归档',
        group: '关联笔记',
        onItemClick: () => {
          editor.insertInlineContent([
            { type: 'wikiLink', props: { noteId: note.id, title: note.title } },
            ' ',
          ])
        },
      }))
      if (q && !found.some(f => f.title.toLowerCase() === q.toLowerCase()) && onCreateNote) {
        items.push({
          title: `＋ 新建并链接「${q}」`,
          subtext: '创建新笔记并插入双向链接',
          group: '新建',
          onItemClick: () => {
            const created = onCreateNote(q)
            if (created) {
              editor.insertInlineContent([
                { type: 'wikiLink', props: { noteId: created.id, title: created.title } },
                ' ',
              ])
            }
          },
        })
      }
      return items
    },
    [editor, onSearchNotes, onCreateNote],
  )

  return (
    <>
      <BlockNoteView
        editor={editor}
        theme={theme}
        editable={editable}
        onChange={onChange}
        onSelectionChange={onSelectionChange}
        formattingToolbar
        linkToolbar
        sideMenu
        tableHandles
        slashMenu={false}
        filePanel={false}
        emojiPicker={false}
        comments={false}
      >
        <SuggestionMenuController triggerCharacter="/" getItems={getSlashItems} />
        {onSearchNotes && (
          <SuggestionMenuController triggerCharacter="[[" getItems={getWikiItems} />
        )}
        <FilePanelController filePanel={OfflineFilePanel} />
      </BlockNoteView>
      {previewCard && (
        <div
          className="te-preview-card te-ui-chrome"
          data-te-ui="1"
          style={{ left: previewCard.left, top: previewCard.top }}
        >
          <strong>{previewCard.data.title}</strong>
          <div className="te-preview-meta">
            {[previewCard.data.path || '未归档', previewCard.data.updated].filter(Boolean).join(' · ')}
          </div>
          <p>{previewCard.data.excerpt || '（空白笔记）'}</p>
          <small>单击打开 · Ctrl+点击向右分屏打开</small>
        </div>
      )}
    </>
  )
}
