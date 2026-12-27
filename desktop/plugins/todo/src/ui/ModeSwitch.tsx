import { Icon } from './icons'

// Retain both legacy projections until the user explicitly reveals all records.
export type Mode = 'work' | 'both' | 'life'

export function PrivacyToggle({ mode, pending, collapsed, change }: { mode: Mode; pending: boolean; collapsed: boolean; change: (value: Mode) => void }) {
  const hidden = mode !== 'both'
  const title = hidden ? '显示全部内容，包括已隐藏的记录' : '隐藏标记为私密的待办、规划及其他个人记录'
  return <button type="button" data-privacy-toggle aria-pressed={hidden} aria-busy={pending} disabled={pending} title={title}
    onClick={() => change(hidden ? 'both' : 'work')}
    className={'flex min-h-8 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[9px] border-0 px-2 font-[inherit] text-[12px] transition-colors disabled:cursor-wait min-[840px]:min-h-9 min-[840px]:text-[13px] ' +
      (collapsed ? 'min-[840px]:w-9' : 'min-[840px]:justify-start min-[840px]:gap-3 min-[840px]:px-3') +
      (hidden ? ' bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]' : ' bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
    <Icon name={hidden ? 'eyeOff' : 'shield'} className="size-4" />
    <span className={collapsed ? 'min-[840px]:sr-only' : ''}>{hidden ? '显示全部' : '隐私遮挡'}</span>
  </button>
}
