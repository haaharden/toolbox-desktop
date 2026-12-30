import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { TextSelection } from '@tiptap/pm/state'
import { CODE_LANGUAGES, lowlight } from '../languages'

export const CodeBlockEnhanced = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      language: {
        default: null,
        parseHTML: element => {
          const fromPre = element.getAttribute('data-lang')
          if (fromPre) return fromPre.toLowerCase()
          const code = element.querySelector('code')
          const match = code?.className?.match(/language-([a-z0-9_+-]+)/i)
          return match?.[1]?.toLowerCase() || null
        },
        renderHTML: attributes => {
          const lang = String(attributes.language || '').trim().toLowerCase()
          if (!lang || lang === 'plaintext') return {}
          return { 'data-lang': lang }
        },
      },
    }
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: () => {
        if (!this.editor.isActive('codeBlock')) return false
        return this.editor.commands.insertContent('  ')
      },
      'Mod-Enter': () => {
        if (!this.editor.isActive('codeBlock')) return false
        const { $from } = this.editor.state.selection
        const after = $from.after($from.depth)
        const para = this.editor.state.schema.nodes.paragraph!.create()
        const tr = this.editor.state.tr.insert(after, para)
        tr.setSelection(TextSelection.create(tr.doc, after + 1))
        this.editor.view.dispatch(tr.scrollIntoView())
        return true
      },
    }
  },

  addNodeView() {
    return ({ node: initialNode, view, getPos, editor }) => {
      let node = initialNode
      let wrapped = false

      const dom = document.createElement('div')
      dom.className = 'te-codeblock'

      const head = document.createElement('div')
      head.className = 'te-code-head te-ui-chrome'
      head.setAttribute('data-te-ui', '1')
      head.contentEditable = 'false'

      const select = document.createElement('select')
      select.className = 'te-code-lang'
      select.setAttribute('aria-label', '代码语言')
      for (const lang of CODE_LANGUAGES) {
        select.add(new Option(lang.label, lang.id))
      }

      const actions = document.createElement('div')
      actions.className = 'te-code-actions'

      const wrapBtn = document.createElement('button')
      wrapBtn.type = 'button'
      wrapBtn.className = 'te-code-btn'
      wrapBtn.textContent = '折行'
      wrapBtn.title = '切换自动换行'

      const copyBtn = document.createElement('button')
      copyBtn.type = 'button'
      copyBtn.className = 'te-code-btn'
      copyBtn.textContent = '复制'
      copyBtn.title = '复制代码'

      const pre = document.createElement('pre')
      const contentDOM = document.createElement('code')
      pre.append(contentDOM)
      actions.append(wrapBtn, copyBtn)
      head.append(select, actions)
      dom.append(head, pre)

      select.onchange = () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof pos !== 'number' || !editor.isEditable) return
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: select.value }))
      }

      wrapBtn.onclick = e => {
        e.preventDefault()
        e.stopPropagation()
        wrapped = !wrapped
        pre.classList.toggle('te-wrap', wrapped)
        wrapBtn.classList.toggle('on', wrapped)
      }

      let copyTimer: number | undefined
      copyBtn.onclick = async e => {
        e.preventDefault()
        e.stopPropagation()
        const raw = node.textContent || ''
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(raw)
          } else {
            const ta = document.createElement('textarea')
            ta.value = raw
            document.body.append(ta)
            ta.select()
            document.execCommand('copy')
            ta.remove()
          }
          copyBtn.textContent = '已复制'
          clearTimeout(copyTimer)
          copyTimer = window.setTimeout(() => {
            copyBtn.textContent = '复制'
          }, 1600)
        } catch {
          copyBtn.textContent = '失败'
        }
      }

      const sync = () => {
        const lang = String(node.attrs.language || 'plaintext').toLowerCase()
        if (!CODE_LANGUAGES.some(l => l.id === lang)) {
          select.add(new Option(lang, lang))
        }
        select.value = lang
        select.disabled = !editor.isEditable
        pre.setAttribute('data-lang', lang)
        contentDOM.className = lang && lang !== 'plaintext' ? `language-${lang}` : ''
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
          return Boolean((e.target as HTMLElement | null)?.closest('.te-code-head'))
        },
        ignoreMutation(mutation) {
          if ((mutation.target as HTMLElement | null)?.closest?.('.te-code-head')) return true
          return false
        },
        destroy() {
          clearTimeout(copyTimer)
        },
      }
    }
  },
}).configure({
  lowlight,
  defaultLanguage: 'plaintext',
})
