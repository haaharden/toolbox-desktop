import { useRef, useState } from 'react'
import { Button } from '@toolbox/ui'
import preferences from '../../../../skills/toolbox-dot/assets/preferences.txt?raw'
import { Icon } from './icons'
import { muted, type ViewProps } from './shared'

const instructions = preferences.trim()
const disclosure = 'cursor-pointer py-1 text-[13px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]'

export function DotConnection({ state, call, toast }: Omit<ViewProps, 'open'>) {
  const [busy, setBusy] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  const preview = useRef<HTMLDetailsElement>(null)
  const fullView = !state.settings.tasksFolded && !state.settings.lifeOnly
  const inbox = state.settings.dotDriveEnabled === true
  const local = state.settings.dotEnabled === true
  const status = !inbox ? '云端收件箱已关闭' : fullView ? '云端收件箱已开启' : '云端收件箱已暂停'
  const localStatus = !local ? '本机接口已关闭' : state.dotConnected ? '本机接口可用' : '本机接口未启动'

  async function toggle(key: 'dotDriveEnabled' | 'dotEnabled') {
    if (busy) return
    setBusy(true)
    try { await call('configure', { [key]: !state.settings[key] }) }
    catch { /* call displays the error */ }
    finally { setBusy(false) }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(instructions)
      toast?.('已复制，可粘贴到 Dot 对话中')
    } catch {
      if (preview.current) preview.current.open = true
      text.current?.focus()
      text.current?.select()
      toast?.('已选中指令，请按 Ctrl+C 复制')
    }
  }

  return <details data-dot-connection className="group/dot min-w-0 text-[var(--tb-text)]">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg pr-4 pl-6 text-[14px] hover:bg-[var(--tb-row-hover)]">
      <Icon name="spark" className="size-4 text-[var(--tb-muted)]" />
      <span className="font-medium">Dot</span>
      <span role="status" className="flex-1 text-[12.5px] text-[var(--tb-muted)]">{status}{local && ' · ' + localStatus}</span>
      <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)] transition-transform group-open/dot:rotate-90 motion-reduce:transition-none" />
    </summary>
    <div className="grid min-w-0 gap-2.5 px-6 pt-1 pb-4">
      {fullView ? <>
        <p className={muted}>让 Dot 通过 Google 云端硬盘写入待办、思考和反思，无需授权访问电脑。</p>
        <p className={muted}>在云同步中连接 Dot 使用的 Google 账号。待办和思考选「待办与积分」，反思选「习惯与反思」。</p>
        <p className={muted}>在这台设备开启后，首次同步会创建 Google 文档「Toolbox/Dot/Toolbox Dot 收件箱」。请保持文档私密。</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button tone={inbox ? 'neutral' : 'primary'} data-dot-drive-toggle disabled={busy}
            onClick={() => toggle('dotDriveEnabled')}>{inbox ? '关闭收件箱' : '开启收件箱'}</Button>
          <Button onClick={() => void call('openCloud')}>云同步设置</Button>
          <Button tone={inbox ? 'primary' : 'neutral'} onClick={copy}>复制给 Dot 的指令</Button>
        </div>
        <p className={muted}>仅在「全部」视图同步时处理，非实时。同一目录的成功回执只确认一台设备已写入，其他设备需再同步。</p>
        <details ref={preview}>
          <summary className={disclosure}>查看指令</summary>
          <textarea ref={text} readOnly value={instructions} aria-label="给 Dot 的指令" rows={5}
            className="box-border w-full min-w-0 resize-y rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3 font-[inherit] text-[13px] leading-relaxed text-[var(--tb-text)]" />
        </details>
      </> : <p className={muted}>当前视图不处理云端指令。切到「全部」可管理收件箱和复制指令。</p>}
      <details data-dot-local>
        <summary className={disclosure}>高级 · <span role="status">{localStatus}</span></summary>
        <div className="mt-1 grid justify-items-start gap-2">
          <p className={muted}>仅在需要本机工具按当前视图读写时开启。Dot 需要电脑访问权限和在线的桌面端。手动关闭也会暂停本机队列处理。</p>
          {local && !state.dotConnected && <p role="alert" className={muted}>请关闭再开启本机接口，或重启 Toolbox。</p>}
          <Button data-dot-toggle disabled={busy} onClick={() => toggle('dotEnabled')}>{local ? '关闭本机接口' : '开启本机接口'}</Button>
        </div>
      </details>
    </div>
  </details>
}
