const paths = {
  pulse: 'M1 8h3l2-5 3.5 10 2-5H15',
  today: 'M8 2.25v1.5M8 12.25v1.5M2.25 8h1.5M12.25 8h1.5M8 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z',
  edit: 'm9.75 3.25 3 3M3 13l2.75-.7L12.5 5.55a1.95 1.95 0 0 0-2.75-2.75L3 9.55 3 13Z',
  undo: 'M5.75 3.25 2.5 6.5l3.25 3.25M2.5 6.5h6.75a3.5 3.5 0 0 1 0 7',
  sync: 'M13.5 7A5.5 5.5 0 0 0 4 4.1L2.5 5.5m0-2.75V5.5h2.75M2.5 9a5.5 5.5 0 0 0 9.5 2.9l1.5-1.4m0 2.75V10.5h-2.75',
  settings: 'M6.5 2.25h3l.4 1.6 1.25.75 1.6-.45 1.45 2.5-1.25 1.15v1.4l1.25 1.15-1.45 2.5-1.6-.45-1.25.75-.4 1.1h-3l-.4-1.1-1.25-.75-1.6.45-1.45-2.5 1.25-1.15v-1.4L1.8 6.65l1.45-2.5 1.6.45 1.25-.75.4-1.6Z M10 8.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  cloud: 'M4.4 12.5a3.25 3.25 0 0 1-.62-6.44 4.36 4.36 0 0 1 8.44.76 2.86 2.86 0 0 1-.26 5.68H4.4Z',
  star: 'm8 2 1.85 3.75 4.15.6-3 2.9.7 4.15L8 11.45 4.3 13.4l.7-4.15-3-2.9 4.15-.6L8 2Z',
  clock: 'M13.75 8a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 0 1 11.5 0ZM8 4.75V8l2.1 1.4',
  bell: 'M8 2.25v1.25M12.25 10.5H3.75c.9-.9 1.25-2.1 1.25-3.75a3 3 0 1 1 6 0c0 1.65.35 2.85 1.25 3.75ZM6.75 12.75a1.5 1.5 0 0 0 2.5 0',
  alert: 'M7.1 2.75a1.05 1.05 0 0 1 1.8 0l5.1 9.15a1 1 0 0 1-.88 1.5H2.88a1 1 0 0 1-.88-1.5l5.1-9.15ZM8 6.25v2.5m0 2.25h.01',
  down: 'M8 2.75v10.25m-3.75-3.75L8 13l3.75-3.75',
  send: 'M2.25 4h5.5m-5.5 4h4.5m-4.5 4h5.5M9.25 8h4.5m-2.25-2.25L13.75 8l-2.25 2.25',
  repeat: 'M11.75 2.75 14 5l-2.25 2.25M14 5H5.25a2.75 2.75 0 0 0-2.75 2.75M4.25 13.25 2 11l2.25-2.25M2 11h8.75a2.75 2.75 0 0 0 2.75-2.75',
  journal: 'M4 2.25h8.75v11.5H4a1.5 1.5 0 0 1 0-3h8.75M4 2.25a1.5 1.5 0 0 0-1.5 1.5v8.5M6 5.25h4m-4 2.5h4',
  back: 'M10 3.5 5.5 8 10 12.5',
  close: 'm4.25 4.25 7.5 7.5m0-7.5-7.5 7.5',
  search: 'M7.25 12.25a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm3.7-1.3 2.8 2.8',
  folder: 'M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3l1.4 1.5h4.6a1.25 1.25 0 0 1 1.25 1.25v6A1.25 1.25 0 0 1 12.5 13h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z',
  spark: 'M8 2.25 9.35 6.65 13.75 8 9.35 9.35 8 13.75 6.65 9.35 2.25 8 6.65 6.65 8 2.25Z',
  play: 'M5.25 3.75 12.5 8l-7.25 4.25v-8.5Z',
  pause: 'M5.5 3.75v8.5M10.5 3.75v8.5',
  stop: 'M4.5 4.5h7v7h-7v-7Z',
  check: 'm3.5 8.25 3 3 6-6.5',
  inbox: 'M2.5 9.5h3.25l1 1.75h2.5l1-1.75h3.25M3.5 3.25h9l1 6.25v2.75a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V9.5l1-6.25Z',
  target: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Zm0-3a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm0-2.5h.01',
  shield: 'M8 2.25 13 4.25v3.6c0 3.05-2.05 5.2-5 6.15-2.95-.95-5-3.1-5-6.15v-3.6l5-2Z',
  trash: 'M3.5 4.75h9m-7.5 0 .6 8a1 1 0 0 0 1 .95h2.8a1 1 0 0 0 1-.95l.6-8M6.25 4.75V3.5a1 1 0 0 1 1-1h1.5a1 1 0 0 1 1 1v1.25',
  archive: 'M2.5 3.5h11v2.5h-11V3.5Zm1 2.5v6.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6M6.5 8.75h3',
  arrowUpRight: 'M5 11 11 5m0 0H6.25M11 5v4.75',
  copy: 'M5.75 5.75h7v7.5h-7v-7.5Zm-2.5 4.5v-7.5h7',
  flame: 'M8.5 2.25c.2 2.25-1.5 3.4-1.5 5.25 0 1 .7 1.75 1.65 1.75 1.1 0 1.85-1 1.85-2.35 1.4 1.15 2.25 2.7 2.25 4.35a4.75 4.75 0 1 1-9.5 0c0-2.65 1.8-5.15 4.5-7.45l.75-1.55Z',
  eyeOff: 'M2 2l12 12M6.3 4.25Q7.1 4 8 4c3.85 0 6.25 4 6.25 4s-.65 1.1-1.8 2.1M3.55 5.9A10 10 0 0 0 1.75 8S4.15 12 8 12q.9 0 1.7-.25M6.3 7.1a1.9 1.9 0 0 0 2.6 2.6',
  eye: 'M1.75 8s2.4-4 6.25-4 6.25 4 6.25 4-2.4 4-6.25 4-6.25-4-6.25-4Zm6.25 1.75a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
  gift: 'M2.75 6.5h10.5v2.25H2.75V6.5Zm1 2.25h8.5v4.75a1 1 0 0 1-1 1h-6.5a1 1 0 0 1-1-1V8.75ZM8 6.5v8m0-8H5.5a1.5 1.5 0 1 1 0-3c1.6 0 2.5 1.7 2.5 3Zm0 0h2.5a1.5 1.5 0 1 0 0-3C8.9 3.5 8 5.2 8 6.5Z',
  minus: 'M3.5 8h9',
  grip: 'M5.75 4.25h.01M10.25 4.25h.01M5.75 8h.01M10.25 8h.01M5.75 11.75h.01M10.25 11.75h.01',
  more: 'M3.75 8h.01M8 8h.01M12.25 8h.01',
} as const

// The focus of each glyph sits at 12,12. Rounded 1.9-unit strokes keep
// the small navigation glyphs and the larger mode icons optically aligned.
const marks = {
  focus: 'M9.5 2H14.5M12 5V2M18 6L20 4M20.5 13A8.5 8.5 0 1 1 3.5 13A8.5 8.5 0 1 1 20.5 13ZM12 13L15 9',
  work: 'M8 7V5Q8 3.5 9.5 3.5H14.5Q16 3.5 16 5V7M3 9Q3 7 5 7H19Q21 7 21 9V18Q21 20 19 20H5Q3 20 3 18ZM3 11L9 13H15L21 11M12 12V15',
  both: 'M3 5Q3 3 5 3H10V10H3ZM14 3H19Q21 3 21 5V10H14ZM3 14H10V21H5Q3 21 3 19ZM14 14H21V19Q21 21 19 21H14Z',
  life: 'M2.5 11 10.6 4Q12 2.8 13.4 4L21.5 11M5 9V19Q5 20.5 6.5 20.5H10V15H14V20.5H17.5Q19 20.5 19 19V9',
  tasks: 'M4 6 5.5 7.5 8.5 4.5M12 6H20M4 12 5.5 13.5 8.5 10.5M12 12H20M4 18 5.5 19.5 8.5 16.5M12 18H20',
  plans: 'M5 21V4H19L16 8.5 19 13H5',
  meals: 'M3 11H21Q20 19 12 19Q4 19 3 11ZM8.5 20.5H15.5M9 7Q8 5 10 3M14 7Q13 5 15 3',
  reflections: 'M6.5 3.5H19V20.5H6.5Q4 20.5 4 18V6Q4 3.5 6.5 3.5ZM4 18Q4 15.5 6.5 15.5H19M8.5 8H15M8.5 11.5H13',
  thinking: 'M3 6Q3 4 5 4H19Q21 4 21 6V15Q21 17 19 17H11L5 21V17Q3 17 3 15ZM8 9H16M8 12.5H13',
  articles: 'M12 7Q10 4 3 5V18Q10 17 12 20Q14 17 21 18V5Q14 4 12 7ZM12 7V20',
  points: 'M10.5 3.5Q12 2 13.5 3.5L20.5 10.5Q22 12 20.5 13.5L13.5 20.5Q12 22 10.5 20.5L3.5 13.5Q2 12 3.5 10.5ZM9 12H15M12 9V15',
  plus: 'M5 12H19M12 5V19',
  chevron: 'M9 6 15 12 9 18',
  pin: 'M14 3 21 10 19 11 18 10 14.5 14.5 15 18 6 9 9.5 9.5 14 6 13 5ZM10.5 13.5 4 20',
  bookmark: 'M6 5Q6 3 8 3H16Q18 3 18 5V21L12 17 6 21Z',
} as const

export type IconName = keyof typeof paths | keyof typeof marks

export function Icon({ name, className = '', filled = false, open }: { name: IconName; className?: string; filled?: boolean; open?: boolean }) {
  if (Object.hasOwn(marks, name)) {
    const motion = name === 'plus' ? 'add' : name === 'chevron' ? 'disclosure'
      : name === 'pin' || name === 'bookmark' ? name : 'nav'
    return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none"
      data-motion={motion} data-on={filled} data-open={open}
      stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 ' + className}>
      <path d={marks[name as keyof typeof marks]} />
    </svg>
  }
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 ' + className}>
    <path d={paths[name as keyof typeof paths]} />
  </svg>
}
