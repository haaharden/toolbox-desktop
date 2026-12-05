const paths = {
  tasks: 'M7 4h6M7 8h6m-6 4h6M2.5 4h1m-1 4h1m-1 4h1',
  plans: 'M3 14V2m0 1h9.5l-2 3 2 3H3',
  thinking: 'M3 3h10v8H7l-4 3V3Zm2.5 3h5m-5 2.5h3',
  points: 'M8 1.75 14.25 8 8 14.25 1.75 8 8 1.75ZM6 8h4M8 6v4',
  plus: 'M8 3v10M3 8h10',
  edit: 'm9.5 3.5 3 3M3 13l3-.75 7-7a2.12 2.12 0 0 0-3-3l-7 7L3 13Z',
  undo: 'M6 3 2.5 6.5 6 10m-3.5-3.5h6.75a3.75 3.75 0 0 1 0 7.5',
  sync: 'M13.6 7A5.65 5.65 0 0 0 3.9 4L2.5 5.5m0-3v3h3M2.4 9a5.65 5.65 0 0 0 9.7 3l1.4-1.5m0 3v-3h-3',
  settings: 'M6.5 2h3l.4 1.7 1.3.8 1.7-.5 1.5 2.6-1.3 1.2v1.4l1.3 1.2-1.5 2.6-1.7-.5-1.3.8-.4 1.2h-3l-.4-1.2-1.3-.8-1.7.5-1.5-2.6 1.3-1.2V7.8L1.6 6.6 3.1 4l1.7.5 1.3-.8L6.5 2Z M10 8.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  chevron: 'm6 4 4 4-4 4',
  star: 'm8 1.6 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.4l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.6Z',
  clock: 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0ZM8 4.5V8l2.25 1.5',
  alert: 'M7 2.5a1.15 1.15 0 0 1 2 0l5.3 9.5a1 1 0 0 1-.88 1.5H2.58a1 1 0 0 1-.88-1.5L7 2.5ZM8 6v2.5m0 2.5h.01',
  down: 'M8 2.5v10.75m-4-4 4 4 4-4',
  send: 'M2 3.5h6m-6 4.5h5m-5 4.5h6M9 8h5m-2.5-2.5L14 8l-2.5 2.5',
  repeat: 'M12 2.5 14.5 5 12 7.5M14.5 5h-9A3 3 0 0 0 2.5 8M4 13.5 1.5 11 4 8.5M1.5 11h9a3 3 0 0 0 3-3',
  journal: 'M4 2h9v12H4a1.5 1.5 0 0 1 0-3h9M4 2a1.5 1.5 0 0 0-1.5 1.5v9M6 5h4m-4 2.5h4',
} as const

export type IconName = keyof typeof paths

export function Icon({ name, className = '', filled = false }: { name: IconName; className?: string; filled?: boolean }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 ' + className}>
    <path d={paths[name]} />
  </svg>
}
