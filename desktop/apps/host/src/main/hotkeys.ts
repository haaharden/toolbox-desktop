interface HotkeyBackend {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}

export class Hotkeys {
  private entries = new Map<string, { accelerator: string; handler: () => void }>()
  constructor(private readonly backend: HotkeyBackend) {}

  register(namespace: string, key: string, accelerator: string, handler: () => void) {
    const id = namespace + ':' + key
    const current = this.entries.get(id)
    if (!accelerator || typeof handler !== 'function' || !key) return false
    if (current?.accelerator === accelerator) { current.handler = handler; return true }
    const entry = { accelerator, handler }
    try {
      if (!this.backend.register(accelerator, () => entry.handler())) return false
    } catch {
      return false
    }
    this.entries.set(id, entry)
    if (current) this.backend.unregister(current.accelerator)
    return true
  }

  unregister(namespace: string) {
    for (const [id, entry] of this.entries) {
      if (!id.startsWith(namespace + ':')) continue
      this.backend.unregister(entry.accelerator)
      this.entries.delete(id)
    }
  }
}
