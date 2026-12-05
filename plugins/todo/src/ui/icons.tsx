const paths = {
  tasks: 'M6.5 4h7M6.5 8h7m-7 4h7M2.5 4h1m-1 4h1m-1 4h1',
  plans: 'M3.5 14V2.5m0 1h9l-1.9 2.75L12.5 9h-9',
  thinking: 'M3 3.25h10v7.5H7.2L3.5 13.5v-2.75H3v-7.5Zm2.5 3h5m-5 2.5h3',
  points: 'M8 2 14 8 8 14 2 8 8 2ZM6 8h4M8 6v4',
  plus: 'M8 3.25v9.5M3.25 8h9.5',
  edit: 'm9.75 3.25 3 3M3 13l2.75-.7L12.5 5.55a1.95 1.95 0 0 0-2.75-2.75L3 9.55 3 13Z',
  undo: 'M5.75 3.25 2.5 6.5l3.25 3.25M2.5 6.5h6.75a3.5 3.5 0 0 1 0 7',
  sync: 'M13.5 7A5.5 5.5 0 0 0 4 4.1L2.5 5.5m0-2.75V5.5h2.75M2.5 9a5.5 5.5 0 0 0 9.5 2.9l1.5-1.4m0 2.75V10.5h-2.75',
  settings: 'M6.5 2.25h3l.4 1.6 1.25.75 1.6-.45 1.45 2.5-1.25 1.15v1.4l1.25 1.15-1.45 2.5-1.6-.45-1.25.75-.4 1.1h-3l-.4-1.1-1.25-.75-1.6.45-1.45-2.5 1.25-1.15v-1.4L1.8 6.65l1.45-2.5 1.6.45 1.25-.75.4-1.6Z M10 8.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  chevron: 'm6 4.25 4 3.75-4 3.75',
  star: 'm8 2 1.85 3.75 4.15.6-3 2.9.7 4.15L8 11.45 4.3 13.4l.7-4.15-3-2.9 4.15-.6L8 2Z',
  clock: 'M13.75 8a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 0 1 11.5 0ZM8 4.75V8l2.1 1.4',
  alert: 'M7.1 2.75a1.05 1.05 0 0 1 1.8 0l5.1 9.15a1 1 0 0 1-.88 1.5H2.88a1 1 0 0 1-.88-1.5l5.1-9.15ZM8 6.25v2.5m0 2.25h.01',
  down: 'M8 2.75v10.25m-3.75-3.75L8 13l3.75-3.75',
  send: 'M2.25 4h5.5m-5.5 4h4.5m-4.5 4h5.5M9.25 8h4.5m-2.25-2.25L13.75 8l-2.25 2.25',
  repeat: 'M11.75 2.75 14 5l-2.25 2.25M14 5H5.25a2.75 2.75 0 0 0-2.75 2.75M4.25 13.25 2 11l2.25-2.25M2 11h8.75a2.75 2.75 0 0 0 2.75-2.75',
  journal: 'M4 2.25h8.75v11.5H4a1.5 1.5 0 0 1 0-3h8.75M4 2.25a1.5 1.5 0 0 0-1.5 1.5v8.5M6 5.25h4m-4 2.5h4',
  back: 'M10 3.5 5.5 8 10 12.5',
  close: 'm4.25 4.25 7.5 7.5m0-7.5-7.5 7.5',
} as const

export type IconName = keyof typeof paths

export function Icon({ name, className = '', filled = false }: { name: IconName; className?: string; filled?: boolean }) {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 ' + className}>
    <path d={paths[name]} />
  </svg>
}
