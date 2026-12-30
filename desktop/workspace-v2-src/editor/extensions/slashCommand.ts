import type { Editor } from '@tiptap/core'

export interface SlashItem {
  id: string
  label: string
  desc: string
  keywords: string
  icon: string
  run: (editor: Editor) => void
}

export interface SlashController {
  handleKeyDown: (e: KeyboardEvent) => boolean
  openAtSelection: () => void
  update: () => void
  hide: () => void
  destroy: () => void
}

const SLASH_RE = /(?:^|\s)[/／]([a-zA-Z0-9\u4e00-\u9fa5_-]{0,24})$/

function setHeadingSmart(editor: Editor, level: 1 | 2 | 3 | 4) {
  if (editor.isActive('taskItem')) {
    editor.chain().focus().liftListItem('taskItem').setHeading({ level }).run()
  } else if (editor.isActive('listItem')) {
    editor.chain().focus().liftListItem('listItem').setHeading({ level }).run()
  } else {
    editor.chain().focus().setHeading({ level }).run()
  }
}

export function attachSlashCommand(
  root: HTMLElement,
  editor: Editor,
  actions: {
    openImagePicker: () => void
    openTableDialog: () => void
    triggerWikiLink: () => void
  },
): SlashController {
  const catalog: SlashItem[] = [
    {
      id: 'h1',
      label: '标题 1',
      desc: '大章节标题 (#)',
      keywords: 'h1 heading title bt biaoti 一级标题',
      icon: 'H1',
      run: ed => setHeadingSmart(ed, 1),
    },
    {
      id: 'h2',
      label: '标题 2',
      desc: '二级小节标题 (##)',
      keywords: 'h2 heading title bt biaoti 二级标题',
      icon: 'H2',
      run: ed => setHeadingSmart(ed, 2),
    },
    {
      id: 'h3',
      label: '标题 3',
      desc: '三级子标题 (###)',
      keywords: 'h3 heading title bt biaoti 三级标题',
      icon: 'H3',
      run: ed => setHeadingSmart(ed, 3),
    },
    {
      id: 'h4',
      label: '标题 4',
      desc: '四级小标题 (####)',
      keywords: 'h4 heading title bt biaoti 四级标题',
      icon: 'H4',
      run: ed => setHeadingSmart(ed, 4),
    },
    {
      id: 'bulletList',
      label: '项目列表',
      desc: '无序圆点列表 (-)',
      keywords: 'ul list bullet lb liebiao 无序列表',
      icon: '•',
      run: ed => ed.chain().focus().toggleBulletList().run(),
    },
    {
      id: 'orderedList',
      label: '编号列表',
      desc: '有序数字列表 (1. / 1、)',
      keywords: 'ol list number bh bianhao 有序列表',
      icon: '1.',
      run: ed => ed.chain().focus().toggleOrderedList().run(),
    },
    {
      id: 'taskList',
      label: '任务清单',
      desc: '可勾选复选框 (- [ ] / 【】)',
      keywords: 'todo task check checkbox rw qingdan 待办 清单',
      icon: '☑',
      run: ed => ed.chain().focus().toggleTaskList().run(),
    },
    {
      id: 'image',
      label: '插入图片',
      desc: '块级图片卡片，支持缩放与灯箱',
      keywords: 'img image pic photo tu tupian 图片',
      icon: '🖼',
      run: () => actions.openImagePicker(),
    },
    {
      id: 'table',
      label: '插入表格',
      desc: '支持增删行列与列宽拖动',
      keywords: 'table grid bg biaoge 表格',
      icon: '▦',
      run: () => actions.openTableDialog(),
    },
    {
      id: 'codeBlock',
      label: '代码块',
      desc: '离线语法高亮与一键复制',
      keywords: 'code pre dm daima 代码',
      icon: '</>',
      run: ed => ed.chain().focus().setCodeBlock().run(),
    },
    {
      id: 'callout',
      label: '提示块 Callout',
      desc: 'Obsidian 风格可折叠提示框',
      keywords: 'callout tip note warn ts tishi 提示框',
      icon: '✦',
      run: ed => ed.chain().focus().setCallout({ kind: 'tip' }).run(),
    },
    {
      id: 'blockquote',
      label: '引用',
      desc: '段落引述 (> / 》)',
      keywords: 'quote blockquote yy yinyong 引用',
      icon: '❝',
      run: ed => ed.chain().focus().toggleBlockquote().run(),
    },
    {
      id: 'divider',
      label: '分隔线',
      desc: '水平分隔线 (--- / ———)',
      keywords: 'hr divider line fg fengexian 分割线',
      icon: '―',
      run: ed => ed.chain().focus().setHorizontalRule().run(),
    },
    {
      id: 'wikilink',
      label: '双向链接',
      desc: '插入 [[笔记]] 内部关联',
      keywords: 'link wikilink sl shuanglian 链接 笔记',
      icon: '[[',
      run: () => actions.triggerWikiLink(),
    },
    {
      id: 'date',
      label: '今日日期',
      desc: '插入今天日期 (YYYY-MM-DD)',
      keywords: 'date today rq riqi 日期 今天',
      icon: '📅',
      run: ed => {
        const d = new Date()
        const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        ed.chain().focus().insertContent(stamp).run()
      },
    },
    {
      id: 'time',
      label: '当前时间',
      desc: '插入此刻时间 (HH:mm)',
      keywords: 'time now sj shijian 时间',
      icon: '⏱',
      run: ed => {
        const d = new Date()
        const stamp = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        ed.chain().focus().insertContent(stamp).run()
      },
    },
  ]

  const popup = document.createElement('div')
  popup.className = 'te-slash te-ui-chrome'
  popup.setAttribute('data-te-ui', '1')
  popup.setAttribute('role', 'listbox')
  popup.hidden = true
  root.append(popup)

  let filtered: SlashItem[] = []
  let activeIdx = 0
  let triggerRange: { from: number; to: number } | null = null
  let syntheticSlash = false

  function hide() {
    popup.hidden = true
    triggerRange = null
    filtered = []
    syntheticSlash = false
  }

  function apply(idx: number) {
    const item = filtered[idx]
    if (!item || !triggerRange) return
    const range = triggerRange
    hide()
    if (range.to > range.from) {
      editor.chain().focus().deleteRange(range).run()
    }
    item.run(editor)
  }

  function render() {
    if (!triggerRange || !filtered.length) {
      popup.hidden = true
      return
    }
    popup.replaceChildren()
    filtered.forEach((item, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'te-slash-item' + (i === activeIdx ? ' active' : '')
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', String(i === activeIdx))

      const ico = document.createElement('span')
      ico.className = 'te-slash-ico'
      ico.textContent = item.icon

      const textCol = document.createElement('span')
      textCol.className = 'te-slash-txt'
      const title = document.createElement('strong')
      title.textContent = item.label
      const desc = document.createElement('small')
      desc.textContent = item.desc
      textCol.append(title, desc)

      btn.append(ico, textCol)
      btn.onmousedown = e => {
        e.preventDefault()
        e.stopPropagation()
      }
      btn.onclick = () => apply(i)
      btn.onmouseenter = () => {
        activeIdx = i
        popup.querySelectorAll('.te-slash-item').forEach((n, j) => n.classList.toggle('active', j === i))
      }
      popup.append(btn)
    })

    popup.hidden = false
    const coords = editor.view.coordsAtPos(triggerRange.to)
    const rootRect = root.getBoundingClientRect()
    const left = Math.max(0, Math.min(coords.left - rootRect.left, Math.max(0, rootRect.width - 256)))
    const below = coords.bottom - rootRect.top + 6
    const maxH = 290
    const spaceBelow = window.innerHeight - coords.bottom
    popup.style.left = `${left}px`
    popup.style.top = spaceBelow < maxH && coords.top > maxH ? `${Math.max(4, coords.top - rootRect.top - Math.min(popup.offsetHeight || maxH, maxH) - 6)}px` : `${below}px`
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
    if ($from.parent.type.name !== 'paragraph' && $from.parent.type.name !== 'heading') {
      hide()
      return
    }
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\0', '\0')
    const match = SLASH_RE.exec(textBefore)
    if (!match) {
      hide()
      return
    }
    const q = (match[1] || '').toLowerCase()
    const slashOffset = Math.max(match[0].lastIndexOf('/'), match[0].lastIndexOf('／'))
    const from = $from.pos - (match[0].length - slashOffset)
    triggerRange = { from, to: $from.pos }
    filtered = q
      ? catalog.filter(it => (it.label + ' ' + it.desc + ' ' + it.keywords).toLowerCase().includes(q))
      : catalog
    activeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1))
    render()
  }

  function openAtSelection() {
    if (!editor.isEditable || editor.isActive('codeBlock')) return
    editor.chain().focus().insertContent('/').run()
    syntheticSlash = true
    update()
  }

  function handleKeyDown(e: KeyboardEvent): boolean {
    if (popup.hidden || !filtered.length) return false
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      activeIdx = (activeIdx + 1) % filtered.length
      render()
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      activeIdx = (activeIdx - 1 + filtered.length) % filtered.length
      render()
      return true
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      apply(activeIdx)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      const removeRange = syntheticSlash && triggerRange && triggerRange.to - triggerRange.from === 1 ? triggerRange : null
      hide()
      if (removeRange) editor.chain().focus().deleteRange(removeRange).run()
      return true
    }
    return false
  }

  return {
    handleKeyDown,
    openAtSelection,
    update,
    hide,
    destroy() {
      popup.remove()
    },
  }
}
