import { createHash } from 'node:crypto'
import { addDays, dayKey, isClockTime, isDateKey, nextOccurrence } from '../dates'
import { journal, ledgerEntry, live, memo, plan, planDone, record, reminder, repeatKinds, rewardItem, rewardRule, stageFocus, string, thought, todo } from '../model'
import type { Documents, Extensions, Plan, Todo } from '../model'
import { canonical, compare } from './merge'

const decoders = { todo, memo, plan, thought, journal, rule: rewardRule, reward: rewardItem, ledger: ledgerEntry }
export type Kind = keyof typeof decoders
export type VaultRow = { kind: Kind; value: ReturnType<typeof todo> | ReturnType<typeof memo> | ReturnType<typeof plan>
  | ReturnType<typeof thought> | ReturnType<typeof journal> | ReturnType<typeof rewardRule> | ReturnType<typeof rewardItem> | ReturnType<typeof ledgerEntry> }
export type Markdown = { rows: VaultRow[]; focus?: ReturnType<typeof stageFocus> }
export const rowKey = ({ kind, value }: VaultRow) => kind + ':' + value.id
export const fingerprint = (source: string | Uint8Array) => createHash('sha256').update(source).digest('hex')
const fail = (message: string): never => { throw new Error(message) }
const lf = (text: string) => text.replace(/\r\n?/g, '\n')
const omit = (data: Extensions, ...keys: string[]) => Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)))
const hasText = (value: string) => value.trim() || fail('缺少内容')
const asDate = (value: unknown) => typeof value === 'string' && isDateKey(value) ? value : fail('日期无效')
const ident = (id: string) => ` <!-- id:${encodeURIComponent(id).replaceAll('--', '%2D%2D')} -->`
const pullId = (line: string): [string, string | undefined] => {
  const match = /[ \t]+<!--\s*id:\s*([^\s]+)\s*-->[ \t]*$/.exec(line)
  if (!match && /<!--\s*id:/.test(line)) fail('ID 注释格式无效')
  return match ? [line.slice(0, match.index), decodeURIComponent(match[1]!)] : [line, undefined]
}
const uuid = (seed: string) => {
  const h = fingerprint(seed)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

// A small YAML subset: scalar values, JSON flow arrays/objects and indented scalar lists.
function scalar(raw: string): unknown {
  const value = raw.trim()
  if (!value) return ''
  if (/^[\[{"]/.test(value) || /^(?:true|false|null|-?(?:0|[1-9]\d*))$/.test(value)) return JSON.parse(value)
  if (value.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(value)) return fail('YAML 单引号未闭合')
    return value.slice(1, -1).replaceAll("''", "'")
  }
  if (/^[|>&*!]/.test(value)) return fail('不支持的 YAML 标记')
  return value.replace(/\s+#.*$/, '')
}
function yaml(source: string) {
  const result: Extensions = Object.create(null)
  let list: unknown[] | undefined
  const lines = source.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*(?:#.*)?$/.test(line)) continue
    const bullet = /^ +-[ \t]+(.+)$/.exec(line)
    if (bullet && list) { list.push(scalar(bullet[1]!)); continue }
    const field = /^([\w.-]+):(?:\s*(.*))$/.exec(line)
    const key = field?.[1]
    if (!key || Object.hasOwn(result, key)) return fail('YAML 第 ' + (i + 1) + ' 行格式无效或字段重复')
    const value = field[2]!
    list = !value && /^ +-[ \t]+/.test(lines[i + 1] ?? '') ? [] : undefined
    result[key] = list ?? scalar(value)
  }
  return result
}
const plainKey = /^[\w.-]+$/
function front(values: Extensions, body = '') {
  const normal = Object.entries(values).filter(([key]) => plainKey.test(key) && key !== '_toolboxExtensions')
  const extra = Object.entries(values).filter(([key]) => !plainKey.test(key) || key === '_toolboxExtensions')
  if (extra.length) normal.push(['_toolboxExtensions', Object.fromEntries(extra)])
  return '---\n' + normal.filter(([, v]) => v !== undefined).map(([key, val]) => key + ': ' + canonical(val)).join('\n') + '\n---\n' + lf(body)
}
function unfront(source: string) {
  if (!source.startsWith('---\n')) return fail('缺少 YAML frontmatter（---）')
  const end = source.indexOf('\n---', 3)
  if (end === -1 || !['', '\n'].includes(source.charAt(end + 4))) return fail('YAML frontmatter 未闭合')
  const values = yaml(source.slice(4, end))
  return { values: { ...record(values._toolboxExtensions ?? {}), ...omit(values, '_toolboxExtensions') }, body: source.slice(end + 5) }
}

function inline(text: string) {
  return lf(text).split('\n').map((line, i) => i === 0 && (!line || /^(?:\\|\s)|\s$|<!--\s*id:/.test(line))
    ? '\\' + JSON.stringify(line) : line)
}
const singleLine = (value: string) => value.includes('\n') ? '\\' + JSON.stringify(lf(value)) : inline(value)[0]!
const uninline = (line: string) => line.startsWith('\\"') ? string(JSON.parse(line.slice(1))) : line
const machine = (data: Extensions) => '<!-- data: ' + canonical(Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined))).replaceAll('-->', '--\\u003e') + ' -->'
const readMachine = (line: string) => {
  const m = /^<!-- data: (.*) -->$/.exec(line)
  return m ? record(JSON.parse(m[1]!)) : fail('数据注释格式无效')
}
const escapedBody = (line: string) => /^(?:\\|[-*+] \[[ xX]\]|> 第一步：|<!-- data:)/.test(line) ? '\\' + line : line

const energies = { deep: '[🧠深度]', steady: '[🛠常规]', quick: '[⚡顺手]' } as const
const slots = { morning: '[上午]', afternoon: '[下午]', evening: '[晚上]', any: '[任意]' } as const
const labels = (map: Record<string, string>, token: string) => Object.keys(map).find(key => map[key] === token)
const timeSlotTokens = /^(?:\[上午\]|\[下午\]|\[晚上\]|\[任意\]) /
const energyTokens = /^(?:\[🧠深度\]|\[🛠常规\]|\[⚡顺手\]) /
const taskPrefix = /^(?:\[P[0-3]\]|#[123]|\[(?:🧠深度|🛠常规|⚡顺手|上午|下午|晚上|任意)\]) /i
const taskSuffix = / (?:📅|🔁|🔔|@)/
const quoteText = (title: string) => title.startsWith('\\') || taskPrefix.test(title) || taskSuffix.test(title) ? '\\' + JSON.stringify(title) : title
function taskLines(row: Todo, plans: Map<string, string>, radar: boolean, indent: string) {
  const [title, ...body] = inline(row.text)
  const clean = title!.startsWith('\\"') ? title! : quoteText(title!)
  const r = row.reminder
  const target = row.planScope === 'day' && row.planTarget && isDateKey(row.planTarget) ? row.planTarget : null
  const planLabel = row.planId === null ? null : plans.get(row.planId) ?? row.planId
  const tags = [row.priority === 'p2' ? '' : `[${row.priority.toUpperCase()}]`, row.focusOrder === null ? '' : '#' + row.focusOrder,
    row.energy ? energies[row.energy] : '', row.timeSlot ? slots[row.timeSlot] : ''].filter(Boolean)
  const date = r ? r.date + ' ' + r.time : target
  const tail = [date ? '📅' + date : '', r && r.repeat.kind !== 'none' ? '🔁' + r.repeat.kind : '',
    row.strongAlert ? '🔔强' : '', planLabel !== null ? '@' + (/^[^\s"\\<>]+$/u.test(planLabel) ? planLabel : JSON.stringify(planLabel)) : ''].filter(Boolean)
  const metadata = omit(row, 'id', 'text', 'done', 'priority', 'energy', 'timeSlot', 'focusOrder', 'strongAlert', 'nextStep')
  return [`- [${row.done ? 'x' : ' '}] ${[...tags, clean, ...tail].join(' ')}${ident(row.id)}`,
    ...body.map(line => '  ' + escapedBody(line)), ...(row.nextStep ? ['  > 第一步：' + inline(row.nextStep.replaceAll('\n', '\\n'))[0]] : []),
    '  ' + machine({ ...metadata, _nextStep: row.nextStep.includes('\n') || row.nextStep.includes('\\n') ? row.nextStep : undefined,
      _planLabel: planLabel, _radar: radar })].map(line => indent + line).join('\n')
}

type ListBlock = { indent: number; line: string; done: boolean | undefined; body: string[]; extra: Extensions; step?: string }
function blocks(source: string, checks: boolean, allowChildren = false) {
  const result: ListBlock[] = []
  let current: ListBlock | undefined, blanks = 0
  for (const line of source.split('\n')) {
    if (!line) { if (current) blanks++; continue }
    if (/^#{1,6} /.test(line)) { current = undefined; blanks = 0; continue }
    const item = (checks ? /^( {0,2})[-*+] \[([ xX])\] (.*)$/ : /^()[-*+] ()(.*)$/).exec(line)
    if (item && (item[1] === '' || allowChildren && item[1] === '  ')) {
      current = { indent: item[1]!.length, done: checks ? item[2] !== ' ' : undefined, line: item[3]!, body: [], extra: {} }
      result.push(current)
      blanks = 0
      continue
    }
    if (!current || !line.startsWith(' '.repeat(current.indent + 2))) return fail('无法解析列表行：' + line.slice(0, 80))
    if (blanks) current.body.push(...Array.from({ length: blanks }, () => ''))
    blanks = 0
    const part = line.slice(current.indent + 2)
    if (part.startsWith('<!-- data:')) {
      if (Object.keys(current.extra).length) return fail('重复的数据注释')
      current.extra = readMachine(part)
    } else if (checks && part.startsWith('> 第一步：')) {
      if (current.step !== undefined) return fail('重复的第一步')
      current.step = uninline(part.slice('> 第一步：'.length))
    } else current.body.push(part.startsWith('\\') ? part.slice(1) : part)
  }
  return result
}

function parseTasks(source: string, name: string, now: number, zone: string, plans: Map<string, string>, docs: Documents,
  add: (kind: Kind, input: Extensions) => VaultRow) {
  const radar = name === 'tasks/radar.md'
  const previousTodos = new Map(docs.todos.todos.map(row => [row.id, row]))
  let parent: string | undefined
  for (const block of blocks(source, true, true)) {
    const [raw, id] = pullId(block.line)
    const extra = block.extra
    let line = raw, priority = 'p2', energy: string | null = null, timeSlot: string | null = null, focusOrder: number | null = null
    while (taskPrefix.test(line)) {
      const token = line.slice(0, line.indexOf(' '))
      if (/^\[p[0-3]\]$/i.test(token)) priority = token.slice(1, -1).toLowerCase()
      else if (token.startsWith('#')) focusOrder = Number(token.slice(1))
      else if (energyTokens.test(token + ' ')) energy = labels(energies, token)!
      else if (timeSlotTokens.test(token + ' ')) timeSlot = labels(slots, token)!
      line = line.slice(token.length + 1)
    }
    const quoted = /^\\("(?:[^"\\]|\\.)*")(?= |$)/.exec(line)
    const tailStart = quoted ? quoted[0].length : line.search(taskSuffix)
    const title = quoted ? string(JSON.parse(quoted[1]!)) : tailStart < 0 ? line : line.slice(0, tailStart)
    let tail = tailStart < 0 ? '' : line.slice(tailStart).trim()
    let date: string | undefined, time: string | undefined, kind: typeof repeatKinds[number] = 'none', strongAlert = false
    let planId: string | null = null
    while (tail) {
      const token = /^(📅\S+(?: [0-9]{2}:[0-9]{2})?|🔁\S+|🔔强|@(?:"(?:[^"\\]|\\.)*"|\S+))(?= |$)/u.exec(tail)?.[0]
      if (!token) return fail('待办标记无效：' + tail.slice(0, 80))
      if (token.startsWith('📅')) {
        const [d, t] = token.slice('📅'.length).split(' ')
        date = asDate(d)
        if (t !== undefined && !isClockTime(t)) return fail('提醒钟点无效')
        time = t
      } else if (token.startsWith('🔁')) {
        kind = repeatKinds.find(value => token === '🔁' + value) ?? fail('重复周期无效')
      } else if (token === '🔔强') strongAlert = true
      else {
        const key = token.slice(1), name = key.startsWith('"') ? string(JSON.parse(key)) : key
        planId = (name === extra._planLabel && typeof extra.planId === 'string' ? extra.planId : undefined)
          ?? (plans.has(name) ? name : [...plans].find(([, title]) => title === name)?.[0]) ?? fail('找不到规划：' + name)
      }
      tail = tail.slice(token.length).trimStart()
    }
    const text = [title, ...block.body].join('\n')
    hasText(text)
    let taskReminder = null
    const previous = id === undefined ? undefined : previousTodos.get(id)
    if (date && time) {
      const saved = extra.reminder == null ? null : reminder(extra.reminder)
      const anchor = previous?.reminder ?? saved
      const same = (r: typeof saved) => r?.date === date && r.time === time && r.repeat.kind === kind
      if (same(saved) && same(anchor)) taskReminder = saved
      else {
        const base = reminder({ ...anchor, date, time, timeZone: anchor?.timeZone ?? zone,
          repeat: { ...anchor?.repeat, kind }, lastFiredAt: null })
        base.nextAt = nextOccurrence(base, now - 1)
        taskReminder = base
      }
    } else if (kind !== 'none') return fail('重复提醒需要日期和钟点')
    const step = block.step?.replaceAll('\\n', '\n') ?? ''
    const nextStep = typeof extra._nextStep === 'string' && extra._nextStep.replaceAll('\n', '\\n') === block.step ? extra._nextStep : step
    const input = { ...omit(extra, '_nextStep', '_radar', '_planLabel'), id, text, done: block.done, strongAlert, priority, energy, timeSlot, focusOrder,
      planId, nextStep, reminder: taskReminder, bucket: extra._radar === radar ? extra.bucket : radar ? 'radar' : extra.bucket === 'radar' ? 'active' : extra.bucket }
    if (date && !time) Object.assign(input, { planScope: 'day', planTarget: date })
    else if (!date && extra.planScope === 'day' && typeof extra.planTarget === 'string' && isDateKey(extra.planTarget)) Object.assign(input, { planScope: null, planTarget: null })
    if (block.indent) {
      if (!parent) return fail('子任务缺少父任务')
      Object.assign(input, { parentId: parent })
    }
    const row = add('todo', input)
    if (!block.indent) parent = row.value.id
  }
}

const separator = (label: string) => '\n<!-- toolbox:' + label + ' -->\n'
const control = /^\\*<!-- toolbox:(?:plan|group|links|guardrails|journal)\b.* -->$/
const protect = (body: string) => lf(body).split('\n').map(line => control.test(line) ? '\\' + line : line).join('\n')
const unprotect = (body: string) => body.split('\n').map(line => line.startsWith('\\') && control.test(line) ? line.slice(1) : line).join('\n')
const markdownHeading = /^# North Star(?:\n\n|\n|$)/
const focusData = /\n<!-- toolbox:focus-data (.+) -->\n?$/

export function parseMarkdown(name: string, raw: string, docs: Documents, now: number, zone: string,
  planTitles: Map<string, string>, tracked = new Set<string>(), previousId?: string): Markdown {
  const source = lf(raw.replace(/^\uFEFF/, ''))
  const rows: VaultRow[] = []
  const ids = new Set<string>()
  const add = (kind: Kind, input: Extensions): VaultRow => {
    let id = input.id === undefined ? (rows.length === 0 && (kind === 'journal' || kind === 'thought') ? previousId : undefined) : string(input.id)
    if (id === undefined) {
      const seed = name + '\0' + kind + '\0' + canonical(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)))
      let ordinal = 0
      do id = uuid(seed + '\0' + ordinal++); while (ids.has(kind + ':' + id) || tracked.has(kind + ':' + id))
    }
    if (!id.trim()) return fail('ID 不能为空')
    const stamps = kind === 'ledger' ? { createdAt: now } : { createdAt: now, updatedAt: input.createdAt ?? now }
    const result = { kind, value: decoders[kind]({ ...stamps, ...input, id }, kind) }
    const key = rowKey(result)
    if (ids.has(key)) return fail('重复记录 ID：' + id)
    ids.add(key)
    rows.push(result)
    return result
  }
  if (name === 'FOCUS.md') {
    const header = source.replace(markdownHeading, '')
    const match = focusData.exec(header)
    const meta = match ? record(JSON.parse(match[1]!)) : {}
    const body = match ? header.slice(0, match.index) : header
    const parts = body.split(separator('guardrails'))
    let text = parts[0]!, list = parts[1]
    if (parts.length > 2) return fail('重复的 Guardrails 标记')
    if (list === undefined) {
      const heading = /^## Guardrails[ \t]*$/m.exec(text)
      if (heading) { list = text.slice(heading.index); text = text.slice(0, heading.index).replace(/\n+$/, '') }
    }
    const guardrails = list === undefined ? [] : blocks(list, false).map(block => uninline(block.line))
    return { rows, focus: stageFocus({ ...meta, text: unprotect(text), guardrails }) }
  }
  if (name === 'INBOX.md') {
    for (const block of blocks(source, false)) {
      const [title, id] = pullId(block.line)
      const content = [uninline(title), ...block.body].join('\n')
      hasText(content)
      add('memo', { ...block.extra, id, content, archived: false })
    }
  } else if (name.startsWith('tasks/')) parseTasks(source, name, now, zone, planTitles, docs, add)
  else if (name.startsWith('notes/')) {
    const { values, body } = source.startsWith('---') ? unfront(source) : { values: {}, body: source }
    const fallback = /^# (.+)/m.exec(body)?.[1] ?? name.slice('notes/'.length, -3)
    add('thought', { title: fallback, ...values, content: body })
  } else if (name.startsWith('journal/')) {
    for (const entry of source.split(separator('journal'))) {
      const { values, body } = entry.startsWith('---') ? unfront(entry) : { values: {}, body: entry }
      add('journal', { ...values, dateKey: asDate(values.dateKey ?? name.slice('journal/'.length, -3)), content: unprotect(body) })
    }
  } else if (name.startsWith('plans/')) {
    const body = source.split(separator('links'))[0]!
    let parentId: string | undefined
    for (const [index, chunk] of body.split(separator('plan')).entries()) {
      const group = /^## (?:Now|Next|Later|Completed)\n\n/.exec(chunk)
      const { values, body: note } = unfront(group ? chunk.slice(group[0].length) : chunk)
      hasText(string(values.title))
      const row = add('plan', { ...values, note: unprotect(note), parentId: index === 0 ? null : parentId })
      if (index === 0) parentId = row.value.id
    }
  } else if (name === 'rewards/config.md') {
    const sections = source.split(/^## (Rules|Reward Items)\s*$/gm)
    if (sections.length !== 5 || sections[1] !== 'Rules' || sections[3] !== 'Reward Items') return fail('奖励配置缺少 Rules 或 Reward Items 章节')
    for (const [kind, section] of [['rule', sections[2]], ['reward', sections[4]]] as const) {
      const chunks = section!.trim().split(/^### /m)
      if (chunks.shift()) return fail('奖励配置条目需要 ### 标题')
      for (const chunk of chunks) {
        const match = /^(.*)\n```yaml\n([\s\S]+?)\n```\s*$/.exec(chunk)
        if (!match) return fail('奖励配置条目缺少 YAML 代码块')
        const [title, id] = pullId(match[1]!)
        const { values } = unfront('---\n' + match[2] + '\n---\n')
        add(kind, { ...values, id, name: hasText(uninline(title)) })
      }
    }
  } else if (name.startsWith('rewards/ledger-')) {
    for (const block of blocks(source, false)) {
      const [line, id] = pullId(block.line)
      const score = /^([+-]?\d+) · (.*)$/.exec(line)
      if (!score) return fail('流水条目缺少积分')
      add('ledger', { ...block.extra, id, pointsDelta: Number(score[1]), title: uninline(score[2]!),
        detail: block.body.join('\n'), dayKey: asDate(block.extra.dayKey) })
    }
  }
  return { rows }
}

function safeSlug(title: string) {
  return title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item'
}
function itemFile(dir: string, title: string, id: string, used: { has(key: string): boolean }) {
  const slug = safeSlug(title), suffix = /^[a-z0-9]{8}$/i.test(id.slice(0, 8)) ? id.slice(0, 8).toLowerCase() : fingerprint(id).slice(0, 8)
  let candidate = `${dir}/${slug}-${suffix}.md`, n = 0
  while (used.has(candidate)) candidate = `${dir}/${slug}-${fingerprint(id + ':' + ++n).slice(0, 8)}.md`
  return candidate
}

function grouped<T>(values: T[], key: (item: T) => string) {
  const map = new Map<string, T[]>()
  for (const item of values) {
    const id = key(item)
    const rows = map.get(id)
    if (rows) rows.push(item)
    else map.set(id, [item])
  }
  return map
}
const firstLine = (value: string) => lf(value).split('\n')[0]!
const dateOf = (task: Todo, zone: string) => [task.reminder?.nextAt != null ? dayKey(task.reminder.nextAt, zone) : task.reminder?.date,
  task.planScope === 'day' ? task.planTarget : null].filter((date): date is string => typeof date === 'string' && isDateKey(date)).sort(compare)
const taskDate = (task: Todo, zone: string) => dateOf(task, zone)[0] ?? '9999-12-31'
export const isRadar = (task: Todo, today: string, zone: string) => !task.done && (task.bucket === 'radar'
  || (task.bucket === null && dateOf(task, zone).some(date => date > addDays(today, 14))))

export function renderMarkdown(docs: Documents, now: number, zone: string) {
  const files = new Map<string, { text: string; keys: string[] }>()
  const add = (name: string, text: string, kind?: Kind, values: { id: string }[] = []) => files.set(name,
    { text: lf(text), keys: kind ? values.map(value => kind + ':' + value.id) : [] })
  const today = dayKey(now, zone)
  const { stageFocus: focus } = docs.todos
  add('AGENT_GUIDE.md', agentGuide)
  add('FOCUS.md', '# North Star\n\n' + protect(focus.text) + separator('guardrails') + '## Guardrails\n\n'
    + focus.guardrails.map(line => '- ' + singleLine(line)).join('\n')
    + '\n<!-- toolbox:focus-data ' + canonical(omit(focus, 'text', 'guardrails')).replaceAll('-->', '--\\u003e') + ' -->\n')
  const memos = docs.todos.memos.filter(row => live(row) && !row.archived)
  add('INBOX.md', '# Inbox\n\n' + memos.map(row => {
    const [title, ...body] = inline(row.content)
    return '- ' + title + ident(row.id) + '\n' + [...body.map(line => escapedBody(line)), machine(omit(row, 'id', 'content'))]
      .map(line => '  ' + line).join('\n')
  }).join('\n') + '\n', 'memo', memos)
  const plans = docs.todos.plans.filter(live)
  const titles = new Map(plans.map(row => [row.id, firstLine(row.title)]))
  const tasks = docs.todos.todos.filter(live), active = tasks.filter(row => !row.done && !isRadar(row, today, zone)),
    radar = tasks.filter(row => isRadar(row, today, zone)).sort((a, b) => compare(taskDate(a, zone), taskDate(b, zone)) || compare(a.id, b.id))
  const outlines = (rows: Todo[], groups: (task: Todo) => string, radar = false) => {
    const ids = new Set(rows.map(row => row.id))
    const roots = new Set(rows.filter(row => !row.parentId || !ids.has(row.parentId)).map(row => row.id))
    const children = grouped(rows.filter(row => !roots.has(row.id)), row => row.parentId!)
    return [...grouped(rows.filter(row => roots.has(row.id)), groups)].map(([label, parents]) =>
      (label ? '## ' + label + '\n\n' : '') + parents.map(row => [taskLines(row, titles, radar, ''),
        ...(children.get(row.id) ?? []).map(child => taskLines(child, titles, radar, '  '))].join('\n')).join('\n')).join('\n\n')
  }
  const top = active.filter(row => row.focusOrder !== null).sort((a, b) => a.focusOrder! - b.focusOrder!)
  const sections = ['今日必做 Top 3', 'P0', 'P1', 'P2', 'P3']
  const rank = (row: Todo) => row.focusOrder === null ? row.priority.toUpperCase() : sections[0]!
  const activeText = outlines([...top, ...active.filter(row => row.focusOrder === null)].sort((a, b) => sections.indexOf(rank(a)) - sections.indexOf(rank(b))), rank)
  add('tasks/active.md', '# Active Tasks\n\n' + activeText + '\n', 'todo', active)
  add('tasks/radar.md', '# Radar\n\n' + outlines(radar, () => '', true) + '\n', 'todo', radar)
  for (const [month, rows] of grouped(tasks.filter(row => row.done), row => dayKey(row.doneAt ?? row.updatedAt, zone).slice(0, 7))) {
    add(`tasks/archive/${month}.md`, `# Completed ${month}\n\n` + outlines(rows, () => '') + '\n', 'todo', rows)
  }
  for (const root of plans.filter(row => row.parentId === null && row.status !== 'archived')) {
    const children = plans.filter(row => row.parentId === root.id && row.status !== 'archived')
    const group = (row: Plan) => planDone(row) ? 'Completed' : ({ now: 'Now', next: 'Next', later: 'Later' })[row.stage ?? 'later']
    const order = ['Now', 'Next', 'Later', 'Completed']
    const block = (row: Plan) => front(omit(row, 'note', 'parentId'), protect(row.note))
    let previous = ''
    const body = children.sort((a, b) => order.indexOf(group(a)) - order.indexOf(group(b))).map(child => {
      const label = group(child), heading = label !== previous ? '## ' + label + '\n\n' : ''
      previous = label
      return separator('plan') + heading + block(child)
    }).join('')
    const linked = new Set([root.id, ...children.map(row => row.id)])
    const links = tasks.filter(row => !row.done && row.planId && linked.has(row.planId))
    add(itemFile('plans', root.title, root.id, files), block(root) + body + separator('links') + '## Linked active tasks (read-only)\n\n'
      + links.map(row => '- ' + firstLine(row.text) + ident(row.id)).join('\n') + '\n', 'plan', [root, ...children])
  }
  for (const row of docs.thoughts.thoughts.filter(live)) {
    add(itemFile('notes', row.title, row.id, files), front(omit(row, 'content'), row.content), 'thought', [row])
  }
  for (const [date, rows] of grouped(docs.journals.entries.filter(row => live(row) && isDateKey(row.dateKey)), row => row.dateKey)) {
    add(`journal/${date}.md`, rows.map(row => front(omit(row, 'content'), protect(row.content))).join(separator('journal')), 'journal', rows)
  }
  const { rules, rewards, ledger } = docs.rewards
  const config = (rows: (typeof rules[number] | typeof rewards[number])[]) => rows.filter(live).map(row =>
    `### ${singleLine(row.name)}${ident(row.id)}\n\`\`\`yaml\n` + front(omit(row, 'name', 'id')).slice(4, -5) + '\n```\n').join('\n')
  add('rewards/config.md', '# Rewards\n\n## Rules\n\n' + config(rules) + '\n## Reward Items\n\n' + config(rewards))
  files.get('rewards/config.md')!.keys = [...rules.filter(live).map(row => 'rule:' + row.id), ...rewards.filter(live).map(row => 'reward:' + row.id)]
  for (const [month, rows] of grouped(ledger.filter(row => isDateKey(row.dayKey)), row => row.dayKey.slice(0, 7))) {
    add(`rewards/ledger-${month}.md`, '# Reward ledger ' + month + '\n\n' + rows.map(row => {
      const title = singleLine(row.title), delta = (row.pointsDelta >= 0 ? '+' : '') + row.pointsDelta
      return `- ${delta} · ${title}${ident(row.id)}\n` + [...(row.detail ? lf(row.detail).split('\n').map(escapedBody) : []),
        machine(omit(row, 'id', 'title', 'detail', 'pointsDelta'))].map(line => '  ' + line).join('\n')
    }).join('\n') + '\n', 'ledger', rows)
  }
  return files
}

const agentGuide = `# Toolbox Vault

Edit these UTF-8 Markdown files. Toolbox imports valid changes and gives new items stable IDs. Use LF. Keep existing ID comments and generated data comments. Broken files are skipped until fixed.

- **FOCUS.md** — North Star text and a bullet list under Guardrails. Keep the section separator.
- **INBOX.md** — add a bullet per capture. Indent continuation lines by two spaces. Removing a tracked bullet deletes that capture. Use Toolbox triage to archive and create its target together.
- **tasks/active.md** and **tasks/radar.md** — add a checkbox per task. Toggle the checkbox to change completion. Optional tags look like the sample below. A date without a time schedules a day without a notification. Put nested checkboxes and body lines two spaces in; indent a subtask's own details another two spaces. Removing a tracked task line soft-deletes that record. Completed tasks move into the monthly archive.

  \`- [ ] [P0] #1 [🧠深度] [上午] Write draft 📅2026-12-08 13:30 🔁weekly 🔔强 @Plan\`

  \`  > 第一步：Open the document\`

- **plans/** — one file per domain. Root and child metadata (including milestones) are in YAML. Keep child separators. Linked tasks at the end are a read-only mirror.
- **notes/** — add a .md file with optional YAML (title, pinned) and a Markdown body. Without a title, the first heading or filename is used.
- **journal/** — use YYYY-MM-DD.md. Optional YAML fields include title, mood, energyLevel (1–5) and tomorrowOneThing. Markdown below is the journal body.
- **rewards/** — rule and reward fields are in YAML blocks. Monthly ledger entries include audit metadata. Use Toolbox to revoke credit, not line deletion.

YAML accepts plain or quoted strings, booleans, integers, null, JSON-style inline lists and objects, and indented scalar lists. If a task title contains a literal metadata token, quote it like \`\\"A title @literal"\`. Do not edit .toolbox-vault-index.json.
`
