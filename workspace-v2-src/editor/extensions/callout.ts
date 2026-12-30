import { Node, wrappingInputRule } from '@tiptap/core'

export type CalloutKind = 'note' | 'tip' | 'warning' | 'danger' | 'quote'

const CALLOUT_META: Record<CalloutKind, { label: string; icon: string }> = {
  note: { label: '说明', icon: 'ℹ' },
  tip: { label: '提示', icon: '✦' },
  warning: { label: '注意', icon: '⚠' },
  danger: { label: '警告', icon: '✕' },
  quote: { label: '摘录', icon: '❝' },
}

const KINDS: CalloutKind[] = ['note', 'tip', 'warning', 'danger', 'quote']

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (attrs?: { kind?: CalloutKind; title?: string }) => ReturnType
      toggleCallout: (attrs?: { kind?: CalloutKind; title?: string }) => ReturnType
    }
  }
}

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'tip',
        parseHTML: el => {
          const k = el.getAttribute('data-callout') as CalloutKind | null
          return k && KINDS.includes(k) ? k : 'note'
        },
      },
      title: {
        default: '',
        parseHTML: el => el.getAttribute('data-title') || '',
      },
      collapsed: {
        default: false,
        parseHTML: el => el.getAttribute('data-collapsed') === 'true',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ HTMLAttributes }) {
    const kind = KINDS.includes(HTMLAttributes.kind) ? HTMLAttributes.kind : 'note'
    const attrs: Record<string, string> = { 'data-callout': kind }
    if (HTMLAttributes.title) attrs['data-title'] = String(HTMLAttributes.title).slice(0, 120)
    if (HTMLAttributes.collapsed) attrs['data-collapsed'] = 'true'
    return ['div', attrs, 0]
  },

  addCommands() {
    return {
      setCallout:
        attrs =>
        ({ commands }) =>
          commands.wrapIn(this.name, { kind: attrs?.kind || 'tip', title: attrs?.title || '' }),
      toggleCallout:
        attrs =>
        ({ commands }) =>
          commands.toggleWrap(this.name, { kind: attrs?.kind || 'tip', title: attrs?.title || '' }),
    }
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: /^>\s*\[!(note|tip|warning|danger|quote)\]\s*$/i,
        type: this.type,
        getAttributes: match => ({
          kind: (match[1] || 'tip').toLowerCase(),
          title: '',
          collapsed: false,
        }),
      }),
    ]
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () => {
        if (!this.editor.isActive(this.name)) return false
        return this.editor.commands.exitCode() || this.editor.commands.lift(this.name)
      },
    }
  },

  addNodeView() {
    return ({ node: initialNode, view, getPos, editor }) => {
      let node = initialNode

      const dom = document.createElement('div')
      dom.className = 'te-callout'

      const head = document.createElement('div')
      head.className = 'te-callout-head te-ui-chrome'
      head.setAttribute('data-te-ui', '1')
      head.contentEditable = 'false'

      const foldBtn = document.createElement('button')
      foldBtn.type = 'button'
      foldBtn.className = 'te-callout-fold'
      foldBtn.title = '折叠/展开提示块'

      const kindBtn = document.createElement('button')
      kindBtn.type = 'button'
      kindBtn.className = 'te-callout-kind'
      kindBtn.title = '切换提示类型'

      const titleInput = document.createElement('input')
      titleInput.type = 'text'
      titleInput.className = 'te-callout-title'
      titleInput.maxLength = 120

      const contentDOM = document.createElement('div')
      contentDOM.className = 'te-callout-body'

      head.append(foldBtn, kindBtn, titleInput)
      dom.append(head, contentDOM)

      const update = (patch: Record<string, unknown>) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof pos !== 'number') return
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch }))
      }

      foldBtn.onclick = e => {
        e.preventDefault()
        e.stopPropagation()
        update({ collapsed: !node.attrs.collapsed })
      }

      kindBtn.onclick = e => {
        e.preventDefault()
        e.stopPropagation()
        if (!editor.isEditable) return
        const idx = KINDS.indexOf(node.attrs.kind as CalloutKind)
        update({ kind: KINDS[(idx + 1) % KINDS.length] })
      }

      titleInput.onkeydown = e => {
        e.stopPropagation()
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault()
          titleInput.blur()
          editor.commands.focus()
        }
      }
      titleInput.oninput = () => {
        if (!editor.isEditable) return
        update({ title: titleInput.value })
      }

      const sync = () => {
        const kind = (KINDS.includes(node.attrs.kind) ? node.attrs.kind : 'note') as CalloutKind
        const meta = CALLOUT_META[kind]
        dom.dataset.callout = kind
        dom.dataset.collapsed = String(Boolean(node.attrs.collapsed))
        foldBtn.textContent = node.attrs.collapsed ? '▸' : '▾'
        kindBtn.textContent = `${meta.icon} ${meta.label}`
        titleInput.placeholder = meta.label
        titleInput.readOnly = !editor.isEditable
        if (document.activeElement !== titleInput) {
          titleInput.value = node.attrs.title || ''
        }
        contentDOM.hidden = Boolean(node.attrs.collapsed)
      }

      sync()

      return {
        dom,
        contentDOM,
        update(next) {
          if (next.type !== node.type) return false
          node = next
          sync()
          return true
        },
        stopEvent(e) {
          return Boolean((e.target as HTMLElement | null)?.closest('.te-callout-head'))
        },
        ignoreMutation(mutation) {
          if ((mutation.target as HTMLElement | null)?.closest?.('.te-callout-head')) return true
          return false
        },
      }
    }
  },
})
