const paths = {
  cloud: 'M6.5 18.5a4.8 4.8 0 1 1 .1-9.6 6.3 6.3 0 0 1 12.1 1.4 4.2 4.2 0 0 1-.7 8.2H6.5Z',
  sun: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9M12 2v2M12 20v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  moon: 'M20.3 14.5A8.7 8.7 0 0 1 9.5 3.7 8.7 8.7 0 1 0 20.3 14.5Z',
  display: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm7 12v4m-4 0h8',
  history: 'M3.5 10A8.5 8.5 0 1 1 5 17m-2-12v5h5m4-2v4l3 2',
  check: 'm5 12 4.5 4.5L19 7',
  chevronDown: 'm6 9 6 6 6-6',
  utensils: 'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3c-3.5 2-5 6-5 11h5',
  box: 'M12 3 4.5 7.2v9.6L12 21l7.5-4.2V7.2L12 3Zm0 8.5L4.5 7.2M12 11.5l7.5-4.3M12 11.5V21',
  briefcase: 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M4 7h16a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 7Zm0 5.5h16',
  calendar: 'M8 3v3m8-3v3M4.5 9.5h15M5 5.5h14A1.5 1.5 0 0 1 20.5 7v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5Z',
  'check-square': 'm8.5 12.2 2.3 2.3 4.7-4.8M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
  code: 'm8.5 8-4 4 4 4m7-8 4 4-4 4m-2-10-3 12',
  'file-text': 'M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8L14 3.5Zm0 0V8h4.5M9 12.5h6M9 16h4',
  puzzle: 'M11 3.5a2 2 0 0 1 2 2v1h4a1.5 1.5 0 0 1 1.5 1.5v3.5h-1a2 2 0 0 0 0 4h1V19a1.5 1.5 0 0 1-1.5 1.5h-4v-1a2 2 0 0 0-4 0v1H6A1.5 1.5 0 0 1 4.5 19v-3.5h1a2 2 0 0 0 0-4h-1V8A1.5 1.5 0 0 1 6 6.5h3v-1a2 2 0 0 1 2-2Z',
  sparkles: 'm12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm6.5 12 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z',
  timer: 'M9.5 3h5M12 6.5a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0 4v3.5l2.5 1.5',
  wrench: 'M14.7 6.3a4.5 4.5 0 0 0-5.8 5.8L4.2 16.8a1.8 1.8 0 0 0 2.6 2.6l4.7-4.7a4.5 4.5 0 0 0 5.8-5.8l-2.6 2.6-2.6-2.6 2.6-2.6Z',
  settings: 'M4 7h10m4 0h2M4 17h4m4 0h8M16 5a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM10 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  minimize: 'M5 12h14',
  maximize: 'M5.5 5.5h13v13h-13v-13Z',
  restore: 'M8 5.5h10.5V16M5.5 8h10.5v10.5H5.5V8Z',
  fullscreen: 'M15 4.5h4.5V9M9 19.5H4.5V15m15-10.5L14 10M4.5 19.5 10 14',
  exitFullscreen: 'M14 10h4.5M14 10V5.5M14 10l5.5-5.5M10 14H5.5M10 14v4.5M10 14l-5.5 5.5',
  close: 'm6 6 12 12m0-12L6 18',
  alert: 'M10.8 4.4a1.4 1.4 0 0 1 2.4 0l7 12.2a1.4 1.4 0 0 1-1.2 2.1H5a1.4 1.4 0 0 1-1.2-2.1l7-12.2ZM12 9.5v4m0 2.7h.01',
  folder: 'M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V6.5Z',
  packagePlus: 'M12 3 4.5 7.2v9.6L12 21l2.8-1.6M19.5 12V7.2L12 3m0 8.5L4.5 7.2M12 11.5l7.5-4.3M12 11.5V21m6-6v6m-3-3h6',
  packageOpen: 'm12 12-7.5-4.2L12 3.5l7.5 4.3L12 12Zm-7.5-4.2v8.8L12 20.8l7.5-4.2V7.8M12 12v8.8',
  chevronLeft: 'm15 6-6 6 6 6',
  chevronRight: 'm9 6 6 6-6 6',
  refresh: 'M20 11a8 8 0 0 0-13.7-5.6L4 7.7m0-4.2v4.2h4.2M4 13a8 8 0 0 0 13.7 5.6L20 16.3m0 4.2v-4.2h-4.2',
  download: 'M12 4v11m0 0-4-4m4 4 4-4M4.5 17.5v1A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-1',
  copy: 'M9 9.5A1.5 1.5 0 0 1 10.5 8h8A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-9ZM5.5 16H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 4h8a1.5 1.5 0 0 1 1.5 1.5V6',
} as const

export type HostIconName = keyof typeof paths

export function HostIcon({ name, size = 16, strokeWidth = 1.9, className }: {
  name: HostIconName; size?: number; strokeWidth?: number; className?: string
}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className ? 'shrink-0 ' + className : 'shrink-0'}>
    <path d={paths[name]} />
  </svg>
}

export function ThemeGlyph({ dark }: { dark: boolean }) {
  const disk = 'M12 7.5 C14.5 7.5 16.5 9.5 16.5 12 C16.5 14.5 14.5 16.5 12 16.5 C9.5 16.5 7.5 14.5 7.5 12 C7.5 9.5 9.5 7.5 12 7.5 Z'
  const moon = 'M10 3.5 C9 10.5 14 15 20.5 14 C19 19 14.5 21.5 10 20.5 C6 19.5 3.5 16 3.5 12 C3.5 8 6 4.5 10 3.5 Z'
  return <svg data-motion="theme" data-dark={dark} aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path fill="currentColor" fillOpacity={dark ? .22 : .12} d={dark ? moon : disk} />
    <path className="tb-rays" d="M12 2V4M12 20V22M2 12H4M20 12H22M5 5L6.4 6.4M17.6 17.6L19 19M5 19L6.4 17.6M17.6 6.4L19 5" />
  </svg>
}

export function SyncGlyph({ running, success }: { running: boolean; success: boolean }) {
  return <svg data-motion="sync" data-running={running} data-success={success} aria-hidden="true" width="14" height="14"
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path className="tb-arrows" d="M20 10A8.2 8.2 0 0 0 6 6L4 8M4 3.5V8H8.5M4 14A8.2 8.2 0 0 0 18 18L20 16M20 20.5V16H15.5" />
    <path className="tb-synced" pathLength="1" d="M5 12 10 17 19 7" />
  </svg>
}
