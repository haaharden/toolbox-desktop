import { InputRule, Node } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'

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

export interface WikiLinkOptions {
  onOpenNote?: (noteId: string, opts: { split?: boolean; newTab?: boolean }) => void
  onCreateNote?: (title: string) => NoteSearchItem | null
  onSearchNotes?: (query: string) => NoteSearchItem[]
  onGetNotePreview?: (noteId: string) => NotePreviewData | null
}

export interface TagOptions {
  onClickTag?: (tag: string) => void
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    wikiLink: {
      insertWikiLink: (attrs: { noteId: string; title: string }) => ReturnType
    }
  }
}

export const WikiLink = Node.create<WikiLinkOptions>({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return {
      onOpenNote: undefined,
      onCreateNote: undefined,
      onSearchNotes: undefined,
      onGetNotePreview: undefined,
    }
  },

  addAttributes() {
    return {
      noteId: {
        default: '',
        parseHTML: el => el.getAttribute('data-note-id') || '',
      },
      title: {
        default: '',
        parseHTML: el => (el.textContent || '').trim(),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'a[data-note-id]' }]
  },

  renderHTML({ HTMLAttributes }) {
    const noteId = String(HTMLAttributes.noteId || '')
    const title = String(HTMLAttributes.title || noteId || '未命名笔记')
    return ['a', { 'data-note-id': noteId, class: 'te-wikilink' }, title]
  },

  addCommands() {
    return {
      insertWikiLink:
        attrs =>
        ({ commands }) =>
          commands.insertContent([
            { type: this.name, attrs: { noteId: attrs.noteId, title: attrs.title } },
            { type: 'text', text: ' ' },
          ]),
    }
  },
})

export const TagNode = Node.create<TagOptions>({
  name: 'tagNode',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { onClickTag: undefined }
  },

  addAttributes() {
    return {
      tag: {
        default: '',
        parseHTML: el => el.getAttribute('data-tag') || (el.textContent || '').replace(/^#/, ''),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-tag]' }]
  },

  renderHTML({ HTMLAttributes }) {
    const tag = String(HTMLAttributes.tag || '').trim()
    return ['span', { 'data-tag': tag, class: 'te-tag' }, '#' + tag]
  },

  addInputRules() {
    // Typing `#tag ` (with space) converts cleanly into an interactive tag chip
    return [
      new InputRule({
        find: /(?:^|\s)#([\p{L}\p{N}_/-]{1,40})\s$/u,
        handler: ({ state, range, match }) => {
          const tag = match[1]
          if (!tag) return null
          const full = match[0] || ''
          const leadingSpace = full.startsWith(' ') || full.startsWith('\t') ? 1 : 0
          const from = range.from + leadingSpace
          const to = range.to
          const node = this.type.create({ tag })
          state.tr.replaceWith(from, to, [node, state.schema.text(' ')])
        },
      }),
    ]
  },
})

// Floating `[[` autocomplete + Hover Page Preview + Click handler
export interface WikiLinkController {
  handleKeyDown: (e: KeyboardEvent) => boolean
  update: () => void
  hide: () => void
  destroy: () => void
}

const wikiTriggerRe = /\[\[([^\[\]\n]{0,60})$/

export function attachWikiLinkUI(
  root: HTMLElement,
  editor: Editor,
  opts: WikiLinkOptions & TagOptions,
): WikiLinkController {
  const popup = document.createElement('div')
  popup.className = 'te-suggest te-ui-chrome'
  popup.setAttribute('data-te-ui', '1')
  popup.setAttribute('role', 'listbox')
  popup.hidden = true

  const preview = document.createElement('div')
  preview.className = 'te-preview-card te-ui-chrome'
  preview.setAttribute('data-te-ui', '1')
  preview.hidden = true

  root.append(popup, preview)

  let items: Array<{ item?: NoteSearchItem; createTitle?: string }> = []
  let activeIdx = 0
  let triggerRange: { from: number; to: number } | null = null
  let hoverTimer: number | undefined
  let hidePreviewTimer: number | undefined

  function hide() {
    popup.hidden = true
    triggerRange = null
    items = []
  }

  function applyChoice(idx: number) {
    const choice = items[idx]
    if (!choice || !triggerRange) return
    let target = choice.item
    if (!target && choice.createTitle && opts.onCreateNote) {
      target = opts.onCreateNote(choice.createTitle) || undefined
    }
    if (!target) {
      hide()
      return
    }
    editor
      .chain()
      .focus()
      .deleteRange(triggerRange)
      .insertContent([
        { type: 'wikiLink', attrs: { noteId: target.id, title: target.title } },
        { type: 'text', text: ' ' },
      ])
      .run()
    hide()
  }

  function renderPopup() {
    if (!triggerRange) {
      popup.hidden = true
      return
    }
    popup.replaceChildren()
    if (!items.length) {
      const empty = document.createElement('div')
      empty.className = 'te-suggest-empty'
      empty.textContent = '没有匹配的笔记'
      popup.append(empty)
    } else {
      items.forEach((entry, i) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'te-suggest-item' + (i === activeIdx ? ' active' : '')
        btn.setAttribute('role', 'option')
        btn.setAttribute('aria-selected', String(i === activeIdx))
        const titleEl = document.createElement('strong')
        const subEl = document.createElement('small')
        if (entry.createTitle) {
          titleEl.textContent = `＋ 新建并链接「${entry.createTitle}」`
          subEl.textContent = '创建新笔记并插入双向链接'
        } else {
          titleEl.textContent = entry.item!.title
          subEl.textContent = entry.item!.path || entry.item!.preview || '未归档'
        }
        btn.append(titleEl, subEl)
        btn.onmousedown = e => {
          e.preventDefault()
          e.stopPropagation()
        }
        btn.onclick = () => applyChoice(i)
        btn.onmouseenter = () => {
          activeIdx = i
          popup.querySelectorAll('.te-suggest-item').forEach((n, j) => n.classList.toggle('active', j === i))
        }
        popup.append(btn)
      })
    }

    popup.hidden = false
    const coords = editor.view.coordsAtPos(triggerRange.to)
    const rootRect = root.getBoundingClientRect()
    const left = Math.max(0, Math.min(coords.left - rootRect.left, rootRect.width - 260))
    const top = coords.bottom - rootRect.top + 6
    popup.style.left = `${left}px`
    popup.style.top = `${top}px`
  }

  function update() {
    if (!editor.isEditable || editor.isActive('codeBlock') || editor.view.composing) {
      hide()
      return
    }
    const { selection } = editor.state
    if (!selection.empty) {
      hide()
      return
    }
    const { $from } = selection
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\0', '\0')
    const match = wikiTriggerRe.exec(textBefore)
    if (!match) {
      hide()
      return
    }
    const query = (match[1] || '').trim()
    const start = $from.pos - match[0].length
    triggerRange = { from: start, to: $from.pos }
    const found = (opts.onSearchNotes?.(query) || []).slice(0, 8)
    items = found.map(item => ({ item }))
    if (query && !found.some(f => f.title.toLowerCase() === query.toLowerCase()) && opts.onCreateNote) {
      items.push({ createTitle: query })
    }
    activeIdx = Math.min(activeIdx, Math.max(0, items.length - 1))
    renderPopup()
  }

  function handleKeyDown(e: KeyboardEvent): boolean {
    if (popup.hidden || !items.length) return false
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      activeIdx = (activeIdx + 1) % items.length
      renderPopup()
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      activeIdx = (activeIdx - 1 + items.length) % items.length
      renderPopup()
      return true
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      applyChoice(activeIdx)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      hide()
      return true
    }
    return false
  }

  // Click & Hover preview for wikilinks and tags inside editor DOM
  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    const wl = target?.closest('a[data-note-id]') as HTMLElement | null
    if (wl && root.contains(wl)) {
      e.preventDefault()
      e.stopPropagation()
      preview.hidden = true
      const noteId = wl.getAttribute('data-note-id')
      if (noteId) {
        opts.onOpenNote?.(noteId, { split: e.ctrlKey || e.metaKey || e.altKey, newTab: e.shiftKey })
      }
      return
    }
    const tg = target?.closest('span[data-tag]') as HTMLElement | null
    if (tg && root.contains(tg)) {
      e.preventDefault()
      e.stopPropagation()
      const tag = tg.getAttribute('data-tag')
      if (tag) opts.onClickTag?.(tag)
    }
  }

  const onMouseOver = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    const wl = target?.closest('a[data-note-id]') as HTMLElement | null
    if (!wl || !root.contains(wl) || !opts.onGetNotePreview) return
    clearTimeout(hidePreviewTimer)
    clearTimeout(hoverTimer)
    const noteId = wl.getAttribute('data-note-id') || ''
    hoverTimer = window.setTimeout(() => {
      const data = opts.onGetNotePreview?.(noteId)
      if (!data) return
      preview.replaceChildren()
      const h = document.createElement('strong')
      h.textContent = data.title
      const meta = document.createElement('div')
      meta.className = 'te-preview-meta'
      meta.textContent = [data.path || '未归档', data.updated].filter(Boolean).join(' · ')
      const body = document.createElement('p')
      body.textContent = data.excerpt || '（空白笔记）'
      const tip = document.createElement('small')
      tip.textContent = '单击打开 · Ctrl+点击向右分屏打开'
      preview.append(h, meta, body, tip)
      preview.hidden = false
      const rect = wl.getBoundingClientRect()
      const rootRect = root.getBoundingClientRect()
      const left = Math.max(0, Math.min(rect.left - rootRect.left, rootRect.width - 280))
      preview.style.left = `${left}px`
      preview.style.top = `${rect.bottom - rootRect.top + 6}px`
    }, 260)
  }

  const onMouseOut = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (!target?.closest('a[data-note-id]')) return
    clearTimeout(hoverTimer)
    hidePreviewTimer = window.setTimeout(() => {
      if (!preview.matches(':hover')) preview.hidden = true
    }, 180)
  }

  preview.addEventListener('mouseenter', () => clearTimeout(hidePreviewTimer))
  preview.addEventListener('mouseleave', () => {
    preview.hidden = true
  })

  root.addEventListener('click', onClick)
  root.addEventListener('mouseover', onMouseOver)
  root.addEventListener('mouseout', onMouseOut)

  return {
    handleKeyDown,
    update,
    hide,
    destroy() {
      clearTimeout(hoverTimer)
      clearTimeout(hidePreviewTimer)
      root.removeEventListener('click', onClick)
      root.removeEventListener('mouseover', onMouseOver)
      root.removeEventListener('mouseout', onMouseOut)
      popup.remove()
      preview.remove()
    },
  }
}

export const wikiPluginKey = new PluginKey('toolboxWikiAssist')
export function createWikiEscPlugin(getCtrl: () => WikiLinkController | null) {
  return new Plugin({
    key: wikiPluginKey,
    props: {
      handleKeyDown: (_view, event) => Boolean(getCtrl()?.handleKeyDown(event)),
    },
  })
}
