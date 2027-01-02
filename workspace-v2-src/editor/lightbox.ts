// Fullscreen image lightbox (zoom via wheel / buttons, pan via drag, double-click 2x, Esc close).

export function openGlobalLightbox(src: string, alt: string, caption: string) {
  document.querySelector('.te-lightbox')?.remove()
  const overlay = document.createElement('div')
  overlay.className = 'te-lightbox te-ui-chrome'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', caption || alt || '图片预览')

  let scale = 1
  let tx = 0
  let ty = 0
  let dragging = false
  let startX = 0
  let startY = 0

  const bar = document.createElement('div')
  bar.className = 'te-lb-bar'

  const title = document.createElement('span')
  title.className = 'te-lb-title'
  title.textContent = caption || alt || '图片预览'

  const controls = document.createElement('div')
  controls.className = 'te-lb-controls'

  const stage = document.createElement('div')
  stage.className = 'te-lb-stage'

  const img = document.createElement('img')
  img.src = src
  img.alt = alt || ''
  img.draggable = false

  const pct = document.createElement('span')
  pct.className = 'te-lb-pct'
  pct.textContent = '适应'

  const applyTransform = () => {
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`
    pct.textContent = scale === 1 ? '适应' : `${Math.round(scale * 100)}%`
    stage.style.cursor = scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in'
  }

  const mkBtn = (label: string, onClick: () => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.onclick = e => {
      e.stopPropagation()
      onClick()
    }
    return b
  }

  const close = () => {
    window.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === '+' || e.key === '=') {
      scale = Math.min(5, +(scale * 1.25).toFixed(2))
      applyTransform()
    } else if (e.key === '-') {
      scale = Math.max(0.4, +(scale / 1.25).toFixed(2))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    } else if (e.key === '0') {
      scale = 1
      tx = 0
      ty = 0
      applyTransform()
    }
  }

  controls.append(
    mkBtn('−', () => {
      scale = Math.max(0.4, +(scale / 1.25).toFixed(2))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    }),
    pct,
    mkBtn('＋', () => {
      scale = Math.min(5, +(scale * 1.25).toFixed(2))
      applyTransform()
    }),
    mkBtn('1:1', () => {
      if (img.naturalWidth && img.clientWidth) {
        scale = Math.max(1, Math.min(4, +(img.naturalWidth / img.clientWidth).toFixed(2)))
      } else {
        scale = 1.8
      }
      tx = 0
      ty = 0
      applyTransform()
    }),
    mkBtn('适应', () => {
      scale = 1
      tx = 0
      ty = 0
      applyTransform()
    }),
    mkBtn('关闭', close),
  )

  bar.append(title, controls)
  stage.append(img)
  overlay.append(bar, stage)

  stage.addEventListener(
    'wheel',
    e => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      scale = Math.max(0.4, Math.min(5, +(scale * factor).toFixed(2)))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    },
    { passive: false },
  )

  stage.addEventListener('pointerdown', e => {
    if (e.target === stage && scale <= 1) {
      close()
      return
    }
    if (scale <= 1) return
    dragging = true
    startX = e.clientX - tx
    startY = e.clientY - ty
    stage.setPointerCapture(e.pointerId)
    applyTransform()
  })

  stage.addEventListener('pointermove', e => {
    if (!dragging) return
    tx = e.clientX - startX
    ty = e.clientY - startY
    applyTransform()
  })

  stage.addEventListener('pointerup', () => {
    dragging = false
    applyTransform()
  })

  img.addEventListener('dblclick', e => {
    e.stopPropagation()
    if (scale === 1) {
      scale = 2
    } else {
      scale = 1
      tx = 0
      ty = 0
    }
    applyTransform()
  })

  window.addEventListener('keydown', onKey, true)
  document.body.append(overlay)
  applyTransform()
}
