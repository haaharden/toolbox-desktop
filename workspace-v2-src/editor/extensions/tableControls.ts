import type { Editor } from '@tiptap/core'

export interface TableControlsHandle {
  update: () => void
  destroy: () => void
}

export function attachTableControls(root: HTMLElement, editor: Editor): TableControlsHandle {
  const bar = document.createElement('div')
  bar.className = 'te-table-bar te-ui-chrome'
  bar.setAttribute('data-te-ui', '1')
  bar.hidden = true

  const mk = (label: string, title: string, cmd: () => void, cls = '') => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'te-pop-btn' + (cls ? ' ' + cls : '')
    b.textContent = label
    b.title = title
    b.onmousedown = e => {
      e.preventDefault()
      e.stopPropagation()
    }
    b.onclick = e => {
      e.preventDefault()
      e.stopPropagation()
      cmd()
      update()
    }
    return b
  }

  bar.append(
    mk('+上行', '在上方插入一行', () => editor.chain().focus().addRowBefore().run()),
    mk('+下行', '在下方插入一行', () => editor.chain().focus().addRowAfter().run()),
    mk('-行', '删除当前行', () => editor.chain().focus().deleteRow().run()),
    mk('+左列', '在左侧插入一列', () => editor.chain().focus().addColumnBefore().run()),
    mk('+右列', '在右侧插入一列', () => editor.chain().focus().addColumnAfter().run()),
    mk('-列', '删除当前列', () => editor.chain().focus().deleteColumn().run()),
    mk('表头', '切换表头行', () => editor.chain().focus().toggleHeaderRow().run()),
    mk('删表', '删除整个表格', () => editor.chain().focus().deleteTable().run(), 'danger'),
  )

  root.append(bar)

  function update() {
    if (!editor.isEditable || !editor.isActive('table')) {
      bar.hidden = true
      return
    }
    const { from } = editor.state.selection
    let domAt: Node | null = null
    try {
      domAt = editor.view.domAtPos(from).node
    } catch {
      bar.hidden = true
      return
    }
    const el = domAt.nodeType === 1 ? (domAt as HTMLElement) : domAt.parentElement
    const table = el?.closest('table')
    if (!table || !root.contains(table)) {
      bar.hidden = true
      return
    }
    bar.hidden = false
    const rootRect = root.getBoundingClientRect()
    const tableRect = table.getBoundingClientRect()
    const barW = bar.offsetWidth || 340
    const left = Math.max(0, Math.min(tableRect.left - rootRect.left, rootRect.width - barW))
    const top = Math.max(4, tableRect.top - rootRect.top - bar.offsetHeight - 6)
    bar.style.left = `${left}px`
    bar.style.top = `${top}px`
  }

  return {
    update,
    destroy() {
      bar.remove()
    },
  }
}
