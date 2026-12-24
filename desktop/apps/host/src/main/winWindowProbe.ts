import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ActiveWindowInfo, WindowProbe } from './guardLogic'

// Compact pure Win32 P/Invoke helper (<45 lines C#, strictly no UI Automation).
const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = $utf8NoBom
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class ToolboxGuardWin32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static string Title(IntPtr h) {
    int n = GetWindowTextLength(h);
    if (n <= 0) return "";
    var sb = new StringBuilder(n + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string ProcName(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid == 0) return "";
    try { using (var p = Process.GetProcessById((int)pid)) { return p.ProcessName; } } catch { return ""; }
  }
  public static bool CloseTab(IntPtr h) {
    if (!IsWindow(h) || IsIconic(h)) return false;
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(50);
    if (GetForegroundWindow() != h) return false;
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
    return true;
  }
}
"@
function Read-Win([IntPtr]$h) {
  if ($h -eq [IntPtr]::Zero -or -not [ToolboxGuardWin32]::IsWindow($h)) { return $null }
  return @{
    hwnd = $h.ToInt64().ToString()
    processName = [ToolboxGuardWin32]::ProcName($h)
    title = [ToolboxGuardWin32]::Title($h)
    minimized = [ToolboxGuardWin32]::IsIconic($h)
  }
}
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $req = $line | ConvertFrom-Json
    $op = [string]$req.op
    if ($op -eq 'quit') { break }
    elseif ($op -eq 'active') {
      $h = [ToolboxGuardWin32]::GetForegroundWindow()
      $resp = @{ ok = $true; win = (Read-Win $h) }
    } elseif ($op -eq 'inspect') {
      $h = [IntPtr]([Int64]$req.hwnd)
      $resp = @{ ok = $true; win = (Read-Win $h) }
    } elseif ($op -eq 'closeTab') {
      $h = [IntPtr]([Int64]$req.hwnd)
      $resp = @{ ok = [ToolboxGuardWin32]::CloseTab($h) }
    } elseif ($op -eq 'minimize') {
      $h = [IntPtr]([Int64]$req.hwnd)
      $ok = [ToolboxGuardWin32]::IsWindow($h) -and [ToolboxGuardWin32]::ShowWindow($h, 6)
      $resp = @{ ok = $ok }
    } else {
      $resp = @{ ok = $false; error = 'unknown op' }
    }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 4))
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  }
}
`.trim()

const ENCODED_PS_SCRIPT = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64')

const CLIXML_LINE_RE = /^(?:#<\s*CLIXML\b|<\/?(?:Objs|Obj|TN|T|MS|S|B|I32|Props|ToString)\b)/i

type Pending = {
  resolve: (value: Record<string, unknown>) => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class Win32WindowProbe implements WindowProbe {
  private child?: ChildProcessWithoutNullStreams
  private readyPromise?: Promise<void>
  private cancelStartup?: (reason: Error) => void
  private buffer = ''
  private pending?: Pending
  private chain: Promise<unknown> = Promise.resolve()
  private backoffMs = 2_000
  private retryAfter = 0
  private disposed = false

  constructor(private readonly clock = Date.now) {}

  get pid(): number | null {
    const child = this.child
    return child && !child.killed && child.exitCode === null && typeof child.pid === 'number' ? child.pid : null
  }

  private ensureStarted(): Promise<void> {
    if (this.disposed || process.platform !== 'win32') return Promise.reject(new Error('Win32 probe unavailable'))
    if (this.child && !this.child.killed && this.child.exitCode === null && this.readyPromise) {
      return this.readyPromise
    }
    if (this.clock() < this.retryAfter) {
      return Promise.reject(new Error('Win32 probe backing off'))
    }
    this.buffer = ''
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED_PS_SCRIPT,
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    let resolveReady!: () => void
    let rejectReady!: (err: Error) => void
    let isReady = false
    let startupSettled = false
    const stderrTail: string[] = []
    const withStderr = (message: string) => {
      const detail = stderrTail.join(' | ').slice(-300)
      return detail ? `${message}: ${detail}` : message
    }
    const readyTimer = setTimeout(() => {
      if (!startupSettled) {
        const err = new Error(withStderr('Win32 probe startup timeout'))
        this.teardownChild(child, true, err)
      }
    }, 15_000)

    this.readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = () => {
        if (startupSettled) return
        startupSettled = true
        isReady = true
        stderrTail.length = 0
        clearTimeout(readyTimer)
        if (this.cancelStartup === failStartup) this.cancelStartup = undefined
        this.backoffMs = 2_000
        resolve()
      }
      rejectReady = err => {
        if (startupSettled) return
        startupSettled = true
        stderrTail.length = 0
        clearTimeout(readyTimer)
        if (this.cancelStartup === failStartup) this.cancelStartup = undefined
        reject(err)
      }
    })
    const failStartup = (err: Error) => {
      rejectReady(err)
    }
    this.cancelStartup = failStartup

    child.stdin.on('error', () => { /* ignore EPIPE if child exits during shutdown */ })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return
      this.buffer += chunk
      let idx = this.buffer.indexOf('\n')
      while (idx >= 0) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, '').trim()
        this.buffer = this.buffer.slice(idx + 1)
        idx = this.buffer.indexOf('\n')
        if (!line) continue
        let parsed: Record<string, unknown>
        try { parsed = JSON.parse(line) as Record<string, unknown> } catch { continue }
        if (!isReady && parsed.ready === true) {
          resolveReady()
          continue
        }
        const active = this.pending
        if (active) {
          this.pending = undefined
          clearTimeout(active.timer)
          active.resolve(parsed)
        }
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (this.child !== child || isReady) return
      for (const raw of chunk.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line || CLIXML_LINE_RE.test(line)) continue
        stderrTail.push(line.slice(0, 200))
        if (stderrTail.length > 4) stderrTail.shift()
      }
    })
    child.on('error', err => {
      if (this.child !== child) return
      const startupErr = err instanceof Error ? new Error(withStderr(err.message)) : new Error(withStderr(String(err)))
      this.teardownChild(child, true, startupErr)
    })
    child.on('exit', () => {
      if (this.child !== child) return
      this.teardownChild(child, !this.disposed, new Error(withStderr('Win32 probe exited before ready')))
    })

    return this.readyPromise
  }

  private teardownChild(child: ChildProcessWithoutNullStreams, unexpected: boolean, startupErr?: Error) {
    const cancel = this.child === child ? this.cancelStartup : undefined
    if (this.child === child) {
      this.child = undefined
      this.readyPromise = undefined
      this.cancelStartup = undefined
    }
    if (cancel) {
      cancel(startupErr ?? new Error('Win32 probe stopped before ready'))
    }
    if (this.pending) {
      const p = this.pending
      this.pending = undefined
      clearTimeout(p.timer)
      p.reject(new Error('Win32 probe disconnected'))
    }
    if (unexpected && !this.disposed) {
      this.retryAfter = this.clock() + this.backoffMs
      this.backoffMs = Math.min(30_000, this.backoffMs * 2)
    }
    try { child.stdin.end() } catch { /* ignore */ }
    try { if (child.exitCode === null && !child.killed) child.kill() } catch { /* ignore */ }
  }

  private send(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const run = async () => {
      await this.ensureStarted()
      const child = this.child
      if (!child || child.killed || child.exitCode !== null) throw new Error('Win32 probe not running')
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending?.resolve === resolve) {
            this.pending = undefined
            this.teardownChild(child, true)
            reject(new Error('Win32 probe command timeout'))
          }
        }, 3_000)
        this.pending = { resolve, reject, timer }
        try {
          child.stdin.write(JSON.stringify(payload) + '\n', 'utf8')
        } catch (err) {
          this.pending = undefined
          clearTimeout(timer)
          this.teardownChild(child, true)
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
    }
    const next = this.chain.then(run, run)
    this.chain = next.then(() => {}, () => {})
    return next
  }

  private parseWin(raw: unknown): ActiveWindowInfo | null {
    if (!raw || typeof raw !== 'object') return null
    const row = raw as Record<string, unknown>
    if (typeof row.hwnd !== 'string' || !row.hwnd) return null
    return {
      hwnd: row.hwnd,
      processName: typeof row.processName === 'string' ? row.processName : '',
      title: typeof row.title === 'string' ? row.title : '',
      minimized: Boolean(row.minimized),
    }
  }

  async getActiveWindow(): Promise<ActiveWindowInfo | null> {
    if (this.disposed || process.platform !== 'win32') return null
    try {
      const resp = await this.send({ op: 'active' })
      return resp.ok ? this.parseWin(resp.win) : null
    } catch {
      return null
    }
  }

  async inspectWindow(hwnd: string): Promise<ActiveWindowInfo | null> {
    if (this.disposed || process.platform !== 'win32' || !/^-?\d+$/.test(hwnd)) return null
    try {
      const resp = await this.send({ op: 'inspect', hwnd })
      return resp.ok ? this.parseWin(resp.win) : null
    } catch {
      return null
    }
  }

  async closeActiveTab(hwnd: string): Promise<boolean> {
    if (this.disposed || process.platform !== 'win32' || !/^-?\d+$/.test(hwnd)) return false
    try {
      const resp = await this.send({ op: 'closeTab', hwnd })
      return resp.ok === true
    } catch {
      return false
    }
  }

  async minimizeWindow(hwnd: string): Promise<boolean> {
    if (this.disposed || process.platform !== 'win32' || !/^-?\d+$/.test(hwnd)) return false
    try {
      const resp = await this.send({ op: 'minimize', hwnd })
      return resp.ok === true
    } catch {
      return false
    }
  }

  stopIdle() {
    const child = this.child
    if (!child) return
    try { child.stdin.write('{"op":"quit"}\n', 'utf8') } catch { /* ignore */ }
    this.teardownChild(child, false)
  }

  dispose() {
    this.disposed = true
    this.stopIdle()
  }
}

export const noopWindowProbe: WindowProbe = {
  async getActiveWindow() { return null },
  async inspectWindow() { return null },
  async closeActiveTab() { return false },
  async minimizeWindow() { return false },
}
