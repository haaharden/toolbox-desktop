import { useEffect, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import type { Meal } from '../shared'

type PhotoProps = Pick<PluginUIProps, 'invoke'> & { hash: Meal['hash'] }
const jpegUrl = (jpeg: string) => 'data:image/jpeg;base64,' + jpeg
const supportsToolboxMedia = () => typeof location !== 'undefined' && location.protocol === 'toolbox:'
const mealHashRe = /^[a-f0-9]{64}$/

function usePhoto({ hash, invoke }: PhotoProps) {
  const directUrl = hash && mealHashRe.test(hash) && supportsToolboxMedia()
    ? `toolbox://host/media/meals/${hash}.jpg`
    : undefined
  const [image, setImage] = useState<{ hash: string; src: string }>()
  useEffect(() => {
    if (!hash || directUrl) return
    let live = true
    void invoke('mealPhoto', hash).then(data => {
      if (live) setImage({ hash, src: jpegUrl(data as string) })
    }, () => { if (live) setImage({ hash, src: '' }) })
    return () => { live = false }
  }, [hash, directUrl, invoke])
  const failedDirect = directUrl !== undefined && image?.hash === hash && image.src === ''
  return {
    src: !hash ? '' : directUrl && !failedDirect ? directUrl : image?.hash === hash ? image.src : undefined,
    fail: () => { if (hash) setImage({ hash, src: '' }) },
  }
}

function PhotoIcon() {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="9" cy="10" r="1.7" />
    <path d="m5 19 4-4 2 2 5-6 5 5" />
  </svg>
}

export function Thumbnail(props: PhotoProps) {
  const { src, fail } = usePhoto(props)
  return <span data-meal-thumb className="relative grid shrink-0 place-items-center overflow-hidden rounded-[11px] bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]"
    style={{ width: 'clamp(64px, 36cqw, 96px)', aspectRatio: '6/5', maxHeight: 80 }}>
    {src ? <img src={src} alt="餐照" loading="lazy" decoding="async" onError={fail}
      className="absolute inset-0 size-full object-cover" /> : src === '' ? <PhotoIcon /> : null}
  </span>
}

function Original({ src, close }: { src: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [actualSize, setActualSize] = useState(false)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label="查看餐照" onCancel={close}
    className="m-auto h-dvh max-h-none w-screen max-w-none overflow-hidden border-0 bg-transparent p-0 text-white backdrop:bg-black/85">
    <div className="flex h-12 items-center justify-end gap-1 px-3">
      <button type="button" aria-pressed={actualSize} onClick={() => setActualSize(value => !value)}
        className="cursor-pointer rounded-lg border-0 bg-transparent px-3 py-1.5 text-[13px] text-white hover:bg-white/15">
        {actualSize ? '适应窗口' : '原始尺寸'}
      </button>
      <button type="button" aria-label="关闭大图" onClick={close}
        className="grid size-8 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-white hover:bg-white/15">
        <Icon name="close" className="size-5" />
      </button>
    </div>
    <div className="flex h-[calc(100dvh-3rem)] overflow-auto px-4 pb-4" onClick={close}>
      <img src={src} alt="餐照原图" onClick={event => { event.stopPropagation(); setActualSize(value => !value) }}
        className={'m-auto block shrink-0 ' + (actualSize ? 'max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain')} />
    </div>
  </dialog>
}

export function MealPhoto(props: PhotoProps) {
  const { src, fail } = usePhoto(props)
  const [expanded, setExpanded] = useState(false)
  if (!src) return <div className="grid min-h-36 place-content-center justify-items-center gap-2 rounded-xl bg-[var(--tb-surface-subtle)] text-[13px] text-[var(--tb-muted)]">
    <PhotoIcon />{src === undefined ? '正在加载照片…' : '照片无法显示，请检查同步状态'}
  </div>
  return <>
    <button type="button" aria-label="查看大图" title="查看大图" onClick={() => setExpanded(true)}
      className="relative grid w-full cursor-zoom-in place-items-center overflow-hidden rounded-xl border-0 bg-[var(--tb-surface-subtle)] p-0">
      <img src={src} alt="餐照" onError={fail} className="block max-h-[48vh] w-full object-contain" />
      <span className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-lg bg-black/45 text-white">
        <Icon name="arrowUpRight" />
      </span>
    </button>
    {expanded && <Original src={src} close={() => setExpanded(false)} />}
  </>
}

export async function resizePhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 24 * 1024 * 1024)
    throw Error('请选择 24 MB 以内的 JPG、PNG 或 WebP 照片。')
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('无法读取照片，请选择其他图片。') })
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法处理照片，请重试。')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
    if (!jpeg) throw Error('无法转换照片，请重试。')
    return jpeg
  } finally { bitmap.close() }
}

export function PhotoPicker({ hash, invoke, jpeg, busy, select, reset }: PhotoProps & {
  jpeg?: string; busy: boolean; select: (file: File) => void; reset: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  return <div
    onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
    }}
    onDrop={event => {
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer.files[0]
      if (file && !busy) select(file)
    }}
    className={'rounded-xl ' + (dragging ? 'bg-[var(--tb-warm-surface)] ring-2 ring-[var(--tb-warm)]' : 'bg-[var(--tb-surface-subtle)]')}>
    <input type="file" hidden ref={input} disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) select(file)
    }} />
    {hash || jpeg ? <div className="flex items-center gap-3 p-2.5">
      {jpeg ? <img alt="新餐照预览" src={jpegUrl(jpeg)} className="h-20 w-24 shrink-0 rounded-[10px] object-contain" />
        : <Thumbnail hash={hash} invoke={invoke} />}
      <div className="flex flex-wrap items-center gap-1">
        <Button disabled={busy} onClick={() => input.current?.click()}>更换照片</Button>
        {jpeg && <Button disabled={busy} tone="quiet" onClick={reset}>{hash ? '还原' : '移除'}</Button>}
      </div>
    </div> : <button type="button" disabled={busy} onClick={() => input.current?.click()}
      className="flex min-h-24 w-full cursor-pointer items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--tb-border-strong)] bg-transparent p-3 text-left font-[inherit] text-[var(--tb-text)] hover:border-[var(--tb-warm)]">
      <span className="grid size-10 place-items-center rounded-full bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]"><PhotoIcon /></span>
      <span className="grid gap-1"><strong className="text-[14px] font-semibold">选择餐照</strong>
        <span className="text-[12px] text-[var(--tb-muted)]">也可以把照片拖到这里</span></span>
    </button>}
  </div>
}
