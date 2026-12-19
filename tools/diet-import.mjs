import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { decode } from '../plugins/todo/src/diet/main/model.ts'
import { object, parseMarkdown, requireInput as check } from './diet-markdown.mjs'

const digest = body => createHash('sha256').update(body).digest('hex')
const text = value => typeof value === 'string' && value.trim().length > 0
const list = (xs, where) => {
  check(Array.isArray(xs), where + ' 应为数组')
  return xs
}
function parse(raw) {
  try { return JSON.parse(raw) } catch { throw Error('JSON 格式无效') }
}
async function read(path, optional = false) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path)) }
  catch (e) {
    if (optional && e.code === 'ENOENT') return null
    throw Error('文件不可读，请检查路径与 UTF-8 编码')
  }
}
function validate(doc) {
  const normalized = decode(doc)
  for (const key of ['items', 'recipes', 'notices', 'manuals']) {
    const ids = normalized[key].map(x => x.id)
    check(new Set(ids).size === ids.length, '重复 ID · ' + key)
  }
  return normalized
}
const withoutBom = raw => raw.replace(/^\uFEFF/, '')
const fromDisk = raw => {
  if (raw === null) return decode({ version: 1 })
  const doc = parse(withoutBom(raw))
  check(Array.isArray(doc.items) && Array.isArray(doc.recipes), '本机文档缺少数据，已中止')
  validate(doc)
  // Keep fields owned by other versions, including unknown nested fields.
  return { notices: [], manuals: [], checks: [], ...doc }
}

function stage(current, input, source) {
  const now = Date.now()
  const idFor = (type, key) => 'imp_' + type + '_' + digest(JSON.stringify([source, type, key])).slice(0, 32)
  const seen = new Set()
  const result = structuredClone(current)
  const counts = { inserted: 0, updated: 0, unchanged: 0, deletedKept: 0, editedKept: 0 }
  const warnings = []
  function upsert(collection, key, fields, initial = {}, extra) {
    check(text(key), '缺少稳定标识 · ' + collection)
    const id = idFor(collection, key)
    check(!seen.has(id), '导入标识重复 · ' + collection)
    seen.add(id)
    const rows = result[collection], old = rows.find(row => row.id === id)
    if (old && old.deletedAt != null) { counts.deletedKept++; return id }
    if (collection === 'items' && old && old.kind !== fields.kind) {
      throw Error('稳定标识已被其他种类使用，请另指定 item key')
    }
    const baseline = { ...fields, ...extra }
    const base = JSON.stringify(baseline)
    if (!old) {
      const row = { id, ...fields, ...initial, createdAt: now, updatedAt: now, deletedAt: null }
      if (extra) row.extra = { ...extra, ...initial.extra, base }
      else if (collection === 'notices') row.base = base
      rows.push(row)
      counts.inserted++
      return id
    }
    const previous = extra ? old.extra?.base : old.base
    if (collection !== 'manuals' && !previous) {
      counts.editedKept++
      warnings.push({ id, reason: '缺少可核对基线，保留本机内容' })
      return id
    }
    const original = previous ? parse(previous) : {}
    const before = structuredClone(old)
    let kept = false
    for (const [field, next] of Object.entries(baseline)) {
      const record = extra && Object.hasOwn(extra, field) ? old.extra : old
      if (collection === 'manuals' || same(record[field], original[field])) record[field] = next
      else if (!same(record[field], next)) kept = true
    }
    if (kept) counts.editedKept++
    if (extra) old.extra.base = base
    else if (collection === 'notices') old.base = base
    if (same(before, old)) counts.unchanged++
    else { old.updatedAt = Math.max(now, old.updatedAt + 1); counts.updated++ }
    return id
  }

  const items = list(input.items ?? [], 'items')
  const recipes = list(input.recipes ?? [], 'recipes')
  const notices = list(input.notices ?? [], 'notices')
  check(items.length + recipes.length + notices.length > 0, '没有可导入条目')
  const itemIds = new Map(), recipeIds = new Map()
  for (const item of items) {
    object(item, ['kind', 'key', 'name', 'category', 'amount', 'pairing', 'usage'], 'items')
    const { kind, name, key = kind + ':' + name, category = '', amount = '', pairing = '', usage = '' } = item
    check(['ingredient', 'seasoning'].includes(kind) && text(name), '请核对食材和调味料')
    itemIds.set(key, upsert('items', key, { kind, name, category, safeAmount: amount },
      { safety: 'caution', pinned: false, severity: 'low', reaction: '', note: '', extra: { pending: true } },
      { pairing, usage }))
  }
  function resolveItem(key, kind) {
    const id = itemIds.get(key) ?? idFor('items', key)
    const record = result.items.find(i => i.id === id)
    check(text(key) && record && (!kind || record.kind === kind), '未知条目或类别不符，请核对 itemKey')
    if (record.deletedAt != null) warnings.push({ id, reason: '关联条目已被个人删除' })
    return id
  }
  function resolveRecipe(number) {
    const id = recipeIds.get(number) ?? idFor('recipes', number)
    check(text(number) && result.recipes.some(r => r.id === id), '未知关联食谱编号')
    return id
  }
  for (const r of recipes) {
    object(r, ['number', 'name', 'mealTags', 'steps', 'ingredients', 'seasonings', 'group', 'servings',
      'intro', 'groupNote', 'tip', 'replacement', 'parts'], 'recipes')
    const { number, name, mealTags = [], steps, group = '', servings = '', intro = '', groupNote = '', tip = '', replacement = '' } = r
    check(text(number) && text(name) && text(steps), '食谱缺少编号、名称或做法')
    const parts = list(r.parts, 'parts').map(p => {
      object(p, ['kind', 'name', 'itemKey', 'bind', 'amount', 'optional', 'substitute'], 'parts')
      const { kind, name, amount, optional = false, substitute = false } = p
      check(text(name) && typeof amount === 'string' && (p.bind === undefined || typeof p.bind === 'boolean'), '请明确每项的名称和用量')
      let itemId = ''
      if (p.bind === false) check(p.itemKey === undefined, '未绑定条目不应提供 itemKey')
      else if (p.itemKey !== undefined) itemId = resolveItem(p.itemKey, kind)
      else {
        const candidates = items.filter(i => i.kind === kind && i.name === name)
        check(candidates.length === 1, '未匹配唯一条目，请提供 itemKey 或 bind=false')
        itemId = resolveItem(candidates[0].key ?? kind + ':' + name, kind)
      }
      return { itemId, kind, name, amount, optional, substitute }
    })
    check(parts.some(p => !p.substitute && p.kind === 'ingredient'), '食谱至少需要一项原料')
    const labels = kind => parts.filter(p => !p.substitute && p.kind === kind)
      .map(p => [p.name, p.amount, p.optional ? '（可省）' : ''].filter(Boolean).join(' '))
    recipeIds.set(number, upsert('recipes', number, {
      name, mealTags, ingredients: r.ingredients ?? labels('ingredient'), seasonings: r.seasonings ?? labels('seasoning'), steps,
    }, { safety: 'caution', safePortion: '', note: '', pinned: false },
    { number, group, servings, intro, groupNote, tip, replacement, parts }))
  }
  for (const n of notices) {
    object(n, ['key', 'text', 'category', 'important', 'frequency', 'mealTags', 'triggers', 'time', 'itemKeys', 'recipeNumbers'], 'notices')
    const { key, text, category = '', important = false, frequency = 'manual', mealTags = [],
      triggers = [], time = '', itemKeys = [], recipeNumbers = [] } = n
    const itemRefs = list(itemKeys, 'itemKeys').map(k => resolveItem(k))
    const recipeRefs = list(recipeNumbers, 'recipeNumbers').map(resolveRecipe)
    check(!(triggers.includes('time') && (itemRefs.length || recipeRefs.length) && triggers.length === 1),
      '关联提醒需选择食谱或记餐场景')
    upsert('notices', key, { text, category, important, frequency, mealTags, triggers, time,
      itemIds: itemRefs, recipeIds: recipeRefs }, { enabled: true, pinned: false })
  }
  if (input.markdown !== undefined) {
    check(text(input.title) && text(input.markdown), '请提供手册标题和正文')
    upsert('manuals', 'full', { title: input.title, markdown: input.markdown })
  }
  for (const k of ['items', 'recipes', 'notices', 'manuals']) result[k].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const normalized = validate(result)
  check(same(decode(JSON.parse(JSON.stringify(result))), normalized), '回读不一致')
  return { counts, warnings, body: counts.inserted + counts.updated ? JSON.stringify(result) : null }
}

async function ensureOffline(path) {
  const dir = dirname(path)
  const marker = await read(join(dir, 'diet-reader.json'), true)
  const info = marker && parse(marker)
  const standard = join(process.env.APPDATA || '', 'ToolboxNext', 'plugins', 'todo', 'data', 'diet', 'diet-guide.json')
  if (resolve(path).toLowerCase() === resolve(standard).toLowerCase()) {
    check(process.env.APPDATA && info?.format === 1, '安装版须先升级至 0.1.35 或更高版本，启动并完全退出一次')
    const running = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq ToolboxNext.exe', '/NH', '/FO', 'CSV'], { windowsHide: true })
    check(!/ToolboxNext\.exe/i.test(running.toString()), '请先完全退出 ToolboxNext，包括托盘')
  }
  check(!info?.pid, '应用正在使用数据，或上次异常退出，请正常启动并完全退出后重试')
}

async function replace(path, body, before) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    if (body !== null) {
      await writeFile(temp, body, { flag: 'wx', flush: true, mode: 0o600 })
      check(await read(temp) === body, '临时文件校验失败')
      fromDisk(body)
    }
    await ensureOffline(path)
    check(await read(path, true) === before, '导入期间数据已修改，请重新预览')
    if (body === null) await rm(path)
    else await rename(temp, path)
    check(await read(path, true) === body, '回读不一致，请核对备份')
  } finally { await rm(temp, { force: true }) }
}

function args(rest) {
  const out = {}
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i]
    check(!Object.hasOwn(out, name), '参数重复')
    if (['--apply', '--preview'].includes(name)) out[name] = true
    else {
      check(['--file', '--source', '--supplement', '--report'].includes(name) && rest[i+1] && !rest[i+1].startsWith('--'), '参数错误')
      out[name] = rest[++i]
    }
  }
  check(!(out['--apply'] && out['--preview']) && out['--file'], '请提供 --file，--preview 与 --apply 不可同时使用')
  return out
}

export async function runDietImport(command, rest, path) {
  const options = args(rest)
  const apply = !!options['--apply'], reportFile = options['--report']
  const file = options['--file'], source = options['--source'], supplement = options['--supplement']
  const restoring = command === 'restore'
  check(!reportFile || (!apply && !restoring), '仅导入预览时可生成逐条明细')
  check(!reportFile || resolve(reportFile).toLowerCase() !== resolve(path).toLowerCase(), '明细文件不可覆盖本机数据')
  check(![file, supplement].some(f => f && resolve(f).toLowerCase() === resolve(path).toLowerCase()), '输入与本机数据不能相同')
  const raw = await read(file)
  const input = withoutBom(raw)
  let parsed, backup
  if (restoring) {
    check(!source && !supplement, '回退仅需备份路径')
    backup = parse(input)
    check(backup.version === 1 && (backup.before === null || typeof backup.before === 'string') &&
      digest(backup.before ?? '') === backup.beforeHash, '备份校验失败')
    fromDisk(backup.before)
  } else {
    check(text(source) && /^[\w-]{1,64}$/.test(source), '请提供稳定的 --source（字母、数字、下划线、短横线）')
    if (extname(file).toLowerCase() === '.json') {
      check(!supplement, 'JSON 文件不需要补充文件')
      parsed = object(parse(input), ['items', 'recipes', 'notices', 'title', 'markdown'], 'JSON 根节点')
    } else parsed = parseMarkdown(input, supplement ? parse(withoutBom(await read(supplement))) : {})
    if (reportFile) {
      // The explicit, exclusive private report contains source excerpts. Never echo them to stdout.
      const { markdown, ...preview } = parsed
      if (markdown && preview.issues) {
        const lines = markdown.split(/\r\n?|\n/)
        preview.issues = preview.issues.map(i => ({ ...i, original: lines[i.line - 1] }))
      }
      await writeFile(reportFile, JSON.stringify(preview, null, 2), { mode:0o600, flag:'wx', flush:true })
    }
    if (parsed.issues?.length) {
      console.log(JSON.stringify({ ok: false, written: false, issues: parsed.issues }, null, 2))
      process.exitCode = 2
      return
    }
  }
  const dir = dirname(path)
  let lock
  if (apply) {
    await ensureOffline(path)
    await mkdir(dir, { recursive: true })
    lock = await open(path + '.lock', 'wx').catch(() => { throw Error('已有写入锁，请先核实其他写入进程') })
  }
  try {
    const before = await read(path, true)
    const current = fromDisk(before)
    if (restoring) check(digest(before ?? '') === backup.afterHash, '备份后有新改动，拒绝覆盖')
    const { body, counts, warnings } = restoring ? { body: backup.before } : stage(current, parsed, source)
    const report = { ok: true, mode: apply ? 'apply' : 'preview', written: false, counts, warnings }
    if (apply && (restoring || body !== null) && body !== before) {
      const folder = join(dir, 'backups')
      await mkdir(folder, { recursive: true })
      const dest = join(folder, 'diet-' + Date.now() + '-' + randomUUID() + '.json')
      const snapshot = JSON.stringify({ version: 1, before, beforeHash: digest(before ?? ''), afterHash: digest(body ?? '') })
      await writeFile(dest, snapshot, { flag: 'wx', flush: true, mode: 0o600 })
      check(await read(dest) === snapshot, '备份验证失败')
      report.backup = dest
      await replace(path, body, before)
      report.written = true
    }
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (lock) { await lock.close(); await rm(path + '.lock', { force: true }) }
  }
}
