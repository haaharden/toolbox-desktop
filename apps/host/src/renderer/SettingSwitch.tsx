import type { ComponentPropsWithoutRef } from 'react'

export function SettingSwitch(props: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'role'>) {
  return <label className="relative flex h-8 w-9 shrink-0 cursor-pointer items-center has-[:disabled]:cursor-default has-[:disabled]:opacity-50">
    <input {...props} type="checkbox" role="switch" className="peer sr-only" />
    <span aria-hidden="true" className="h-5 w-9 rounded-full bg-[var(--tb-control-border)] transition-colors after:mt-[3px] after:ml-[3px] after:block after:size-3.5 after:rounded-full after:bg-[var(--tb-surface)] after:shadow-sm after:transition-transform peer-checked:bg-[var(--tb-accent)] peer-checked:after:translate-x-4 peer-checked:after:bg-[var(--tb-accent-fg)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--tb-warm)] motion-reduce:transition-none motion-reduce:after:transition-none" />
  </label>
}
