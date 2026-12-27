#!/usr/bin/env node
/**
 * Local Toolbox utilities and opt-in Dot review queues.
 */
import { createHash, randomUUID } from 'node:crypto'
import { reviewInputs, checkReview } from '../plugins/todo/src/core/focusReview.mjs'
import { computeMealInputDigest, pendingMealPhoto } from '../plugins/todo/src/meals/main/inputDigest.mjs'
import { existsSync } from 'node:fs'
import { withFileLock } from '../plugins/todo/src/infrastructure/fileLock.mjs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const dataDir = process.env.TOOLBOX_DATA_DIR || join(process.env.APPDATA || '', 'ToolboxNext', 'plugins', 'todo', 'data')
const todosFile = join(dataDir, 'todos.json')
const journalsFile = join(dataDir, 'journals.json')
const thoughtsFile = join(dataDir, 'thoughts.json')
const rewardsFile = join(dataDir, 'rewards.json')
const mealsDir = process.env.TOOLBOX_LEGACY_MEALS_DIR || join(dataDir, 'meals')
function pendingMeal(row, includeUnknown = false) {
  return pendingMealPhoto(row, includeUnknown) && existsSync(join(mealsDir, row.hash + '.jpg'))
}
const mealsFile = join(mealsDir, 'meals.json')
const dietDir = join(dataDir, 'diet')
const dietFile = join(dietDir, 'diet-guide.json')
const articlesDir = join(dataDir, 'articles')
const articlesFile = join(articlesDir, 'articles.json')

const MAX_IMAGE_BYTES = 24 * 1024 * 1024
const ASSET_PREFIX = 'article-asset://'
const VALID_ASSET_RE = /^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$/
const VALID_RISKS = new Set(['low', 'medium', 'high'])

function todayDayKey() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

async function readJson(path, fallback) {
  if (!existsSync(path)) return fallback
  const raw = await readFile(path, 'utf8')
  return JSON.parse(raw)
}

async function writeAtomic(path, body, expected, guard) {
  await withFileLock(path, async () => {
    if (expected !== undefined && (await readFile(path, 'utf8').catch(err => {
      if (err.code === 'ENOENT') return null
      throw err
    })) !== expected) throw Error('数据已由其他进程更新，请重试')
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, body, { flush: true })
      for (let i = 0; ; i++) {
        await guard?.()
        try { await rename(temp, path); return }
        catch (err) {
          if (i >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(err?.code ?? '')) throw err
          await delay(20 * 2 ** i)
        }
      }
    } finally {
      await rm(temp, { force: true })
    }
  })
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function getFlag(args, name) {
  const idx = args.indexOf(name)
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined
}

function estimateReadingMinutes(markdown) {
  const plain = markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`#>*_\-~]/g, ' ')
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) ?? []).length
  const words = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length
  return Math.max(1, Math.round((cjk + words * 1.4) / 360))
}

function detectImageExt(bytes, contentType = '', urlOrPath = '') {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  if (bytes.length >= 6 && bytes.subarray(0, 3).toString('ascii') === 'GIF') return 'gif'
  const ct = contentType.toLowerCase()
  if (ct.includes('png')) return 'png'
  if (ct.includes('webp')) return 'webp'
  if (ct.includes('gif')) return 'gif'
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg'
  const cleanPath = urlOrPath.split('?')[0].split('#')[0]
  const e = extname(cleanPath).slice(1).toLowerCase()
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(e)) return e === 'jpeg' ? 'jpg' : e
  return 'jpg'
}

async function ingestImageAsset(ref) {
  let bytes
  let contentType = ''
  if (/^https?:\/\//i.test(ref)) {
    const res = await fetch(ref, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(25_000),
    })
    if (!res.ok) throw Error(`Failed to fetch image ${ref}: HTTP ${res.status}`)
    contentType = res.headers.get('content-type') || ''
    bytes = Buffer.from(await res.arrayBuffer())
  } else {
    const localPath = ref.startsWith('file://') ? fileURLToPath(ref) : ref
    bytes = await readFile(localPath)
  }
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
    throw Error(`Invalid image size (${bytes.length} bytes) for ${ref}`)
  }
  const ext = detectImageExt(bytes, contentType, ref)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const filename = `${hash}.${ext}`
  await mkdir(articlesDir, { recursive: true })
  const targetPath = join(articlesDir, filename)
  if (!existsSync(targetPath)) {
    await writeAtomic(targetPath, bytes)
  }
  return filename
}

async function localizeMarkdownImages(markdown) {
  const regex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  const matches = [...markdown.matchAll(regex)]
  if (!matches.length) return { markdown, assets: [] }

  const assets = new Set()
  let out = ''
  let cursor = 0
  for (const m of matches) {
    const full = m[0]
    const alt = m[1] ?? ''
    const rawRef = m[2] ?? ''
    out += markdown.slice(cursor, m.index)
    cursor = m.index + full.length

    if (rawRef.startsWith(ASSET_PREFIX)) {
      const name = rawRef.slice(ASSET_PREFIX.length)
      if (VALID_ASSET_RE.test(name)) assets.add(name)
      out += full
      continue
    }
    try {
      const filename = await ingestImageAsset(rawRef)
      assets.add(filename)
      out += `![${alt}](${ASSET_PREFIX}${filename})`
    } catch (err) {
      process.stderr.write(`[warn] skipped image ${rawRef}: ${err.message}\n`)
      out += full
    }
  }
  out += markdown.slice(cursor)
  return { markdown: out, assets: [...assets] }
}

function renderDraftInline(text, inlineStyleRanges = [], entityRanges = [], entityByKey = new Map()) {
  if (!text) return ''
  // Collect formatting boundaries cleanly using character-level markers
  const chars = [...text]
  const bold = new Array(chars.length).fill(false)
  const italic = new Array(chars.length).fill(false)
  const linkAt = new Array(chars.length).fill(null)

  for (const r of inlineStyleRanges || []) {
    const start = Math.max(0, r.offset || 0)
    const end = Math.min(chars.length, start + (r.length || 0))
    const style = String(r.style || '').toUpperCase()
    for (let i = start; i < end; i++) {
      if (style === 'BOLD') bold[i] = true
      if (style === 'ITALIC') italic[i] = true
    }
  }
  for (const e of entityRanges || []) {
    const ent = entityByKey.get(String(e.key))
    if (ent?.type === 'LINK' && ent.data?.url) {
      const start = Math.max(0, e.offset || 0)
      const end = Math.min(chars.length, start + (e.length || 0))
      for (let i = start; i < end; i++) linkAt[i] = ent.data.url
    }
  }

  let out = ''
  let i = 0
  while (i < chars.length) {
    const b = bold[i], it = italic[i], lk = linkAt[i]
    let j = i + 1
    while (j < chars.length && bold[j] === b && italic[j] === it && linkAt[j] === lk) j++
    let seg = chars.slice(i, j).join('')
    const trimmed = seg.trim()
    if (trimmed) {
      const lead = seg.slice(0, seg.indexOf(trimmed))
      const trail = seg.slice(seg.indexOf(trimmed) + trimmed.length)
      let inner = trimmed
      if (b && it) inner = `***${inner}***`
      else if (b) inner = `**${inner}**`
      else if (it) inner = `*${inner}*`
      if (lk) inner = `[${inner}](${lk})`
      seg = `${lead}${inner}${trail}`
    }
    out += seg
    i = j
  }
  return out
}

function convertXArticleToMarkdown(tweet) {
  const art = tweet.article
  const lines = []
  const coverUrl = art.cover_media?.media_info?.original_img_url
  if (coverUrl) lines.push(`![](${coverUrl})`, '')

  const mediaById = new Map()
  for (const m of art.media_entities || []) {
    if (m.media_id && m.media_info?.original_img_url) {
      mediaById.set(String(m.media_id), m.media_info.original_img_url)
    }
  }
  const entityByKey = new Map()
  const rawMap = art.content?.entityMap
  if (Array.isArray(rawMap)) {
    for (const entry of rawMap) entityByKey.set(String(entry.key), entry.value)
  } else if (rawMap && typeof rawMap === 'object') {
    for (const [k, v] of Object.entries(rawMap)) entityByKey.set(String(k), v)
  }

  let orderedCounter = 0
  for (const block of art.content?.blocks || []) {
    const type = block.type || 'unstyled'
    if (type !== 'ordered-list-item') orderedCounter = 0

    if (type === 'atomic') {
      for (const er of block.entityRanges || []) {
        const ent = entityByKey.get(String(er.key))
        if (!ent) continue
        if (ent.type === 'DIVIDER') {
          lines.push('---', '')
        } else if (ent.type === 'MEDIA') {
          for (const mi of ent.data?.mediaItems || []) {
            const url = mediaById.get(String(mi.mediaId))
            if (url) lines.push(`![](${url})`, '')
          }
        }
      }
      continue
    }

    const formatted = renderDraftInline(block.text || '', block.inlineStyleRanges, block.entityRanges, entityByKey).trimEnd()
    if (!formatted) continue

    if (type === 'header-one') lines.push(`# ${formatted}`, '')
    else if (type === 'header-two') lines.push(`## ${formatted}`, '')
    else if (type === 'header-three') lines.push(`### ${formatted}`, '')
    else if (type === 'blockquote') lines.push(`> ${formatted}`, '')
    else if (type === 'unordered-list-item') lines.push(`- ${formatted}`)
    else if (type === 'ordered-list-item') {
      orderedCounter++
      lines.push(`${orderedCounter}. ${formatted}`)
    } else {
      lines.push(formatted, '')
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function fetchXStatusPayload(xUrl) {
  const m = /https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i.exec(xUrl.trim())
  if (!m) throw Error(`Unsupported X/Twitter status URL: ${xUrl}`)
  const [, handle, statusId] = m
  const apiUrl = `https://api.fxtwitter.com/${handle}/status/${statusId}`
  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': 'ToolboxArticleReader/1.0' },
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) throw Error(`FxTwitter API HTTP ${res.status} for ${apiUrl}`)
  const data = await res.json()
  const tweet = data?.tweet
  if (!tweet) throw Error('No tweet data returned')

  const screenName = tweet.author?.screen_name || handle
  const source = `X · @${screenName}`
  const sourceUrl = `https://x.com/${screenName}/status/${statusId}`

  if (tweet.article?.content?.blocks?.length) {
    return {
      title: String(tweet.article.title || `Post by @${screenName}`).trim(),
      source,
      sourceUrl,
      contentMarkdown: convertXArticleToMarkdown(tweet),
    }
  }

  const parts = []
  if (tweet.text) parts.push(tweet.text.trim())
  for (const photo of tweet.media?.photos || []) {
    if (photo.url) parts.push(`![](${photo.url})`)
  }
  const firstLine = (tweet.text || '').split('\n').map(s => s.trim()).find(Boolean) || `Post by @${screenName}`
  return {
    title: firstLine.slice(0, 80),
    source,
    sourceUrl,
    contentMarkdown: parts.join('\n\n'),
  }
}

async function addArticleRecord(doc, payload, { upsert = false, commandHash } = {}) {
  const textOnly = !!commandHash
  const title = String(payload.title || '').trim()
  const titleZh = String(payload.titleZh || '').trim()
  const source = String(payload.source || '').trim()
  const sourceUrl = String(payload.sourceUrl || payload.url || '').trim()
  const rawMd = String(payload.contentMarkdown || payload.markdown || payload.content || '').trim()
  const rawMdZh = String(payload.contentMarkdownZh || payload.markdownZh || '').trim()
  if (!title || !rawMd) throw Error('Article requires non-empty title and contentMarkdown')

  // An automated result must never fetch embedded URLs or ingest local files.
  if (textOnly && [rawMd, rawMdZh].some(md => /!\[|<img\b/i.test(md))) throw Error('Dot 回填仅支持纯文字 Markdown')
  if (textOnly && sourceUrl && !/^https?:\/\//i.test(sourceUrl)) throw Error('文章来源只允许 HTTP(S) 链接')
  const { markdown, assets } = textOnly ? { markdown: rawMd, assets: [] } : await localizeMarkdownImages(rawMd)
  const zhRes = rawMdZh && !textOnly ? await localizeMarkdownImages(rawMdZh) : { markdown: rawMdZh, assets: [] }
  const allAssets = [...new Set([...assets, ...zhRes.assets])]
  const readingMinutes = Number.isSafeInteger(payload.readingMinutes) && payload.readingMinutes >= 1
    ? payload.readingMinutes
    : estimateReadingMinutes(markdown)
  const now = Date.now()

  const existingIdx = upsert && sourceUrl
    ? doc.articles.findIndex(a => a.deletedAt === null && a.sourceUrl === sourceUrl)
    : -1

  let saved
  if (existingIdx >= 0) {
    const prev = doc.articles[existingIdx]
    saved = {
      ...prev,
      title,
      titleZh: titleZh || prev.titleZh || '',
      source,
      sourceUrl,
      contentMarkdown: markdown,
      contentMarkdownZh: zhRes.markdown || prev.contentMarkdownZh || '',
      assets: allAssets,
      readingMinutes,
      updatedAt: Math.max(now, prev.updatedAt + 1),
    }
    doc.articles[existingIdx] = saved
  } else {
    saved = {
      id: commandHash ? 'art_' + commandHash.slice(0, 24) : `art_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      title,
      titleZh,
      source,
      sourceUrl,
      contentMarkdown: markdown,
      contentMarkdownZh: zhRes.markdown,
      assets: allAssets,
      readingMinutes,
      read: Boolean(payload.read),
      readProgress: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    if (doc.articles.some(row => row.id === saved.id)) throw Error('该任务已关联文章，未覆盖现有记录')
    doc.articles.push(saved)
  }

  doc.version = 1
  doc.articles.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return saved
}

const [, , domain, subcmd, ...rest] = process.argv

async function snapshot(path, fallback) {
  const expected = existsSync(path) ? await readFile(path, 'utf8') : null
  return { doc: expected === null ? fallback : JSON.parse(expected), expected }
}

async function articleSnapshot() {
  const state = await snapshot(articlesFile, { version: 1, articles: [] })
  const { doc } = state
  if (doc.version !== 1 || !Array.isArray(doc.articles)) throw Error('Invalid articles.json')
  for (const key of ['commands', 'progresses', 'links']) {
    if (doc[key] === undefined) doc[key] = []
    if (!Array.isArray(doc[key])) throw Error('Invalid articles.json')
  }
  return state
}

async function queueInput() {
  const file = getFlag(rest, '--json-file')
  const text = file ? await readFile(file, 'utf8') : getFlag(rest, '--json') ?? await readStdin()
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

// Hash only the request, independent of the resulting status/timestamps, so
// retrying a successful write cannot create a second article or revise an analysis.
const hashInput = input => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const mealInput = m => hashInput([m.id, m.dateKey, m.mealType, m.capturedAt, m.hash, m.note])
const commandInput = c => hashInput([c.id, c.createdAt, c.instruction, c.url])
const settingsNow = () => readJson(join(dataDir, 'settings.json'), {})
const visible = (settings, kind) => settings.dotEnabled !== false && !settings.tasksFolded &&
  !(settings.lifeOnly && kind === 'commands') && (kind !== 'focus' || settings.focusLocal?.ai === true)

async function requireVisible(kind) {
  if (!visible(await settingsNow(), kind)) throw Error('当前视图不可用')
}

const inbox = join(dataDir, 'focus-ai.json')
async function loadFocus(settings) {
  if (!visible(settings, 'focus')) return null
  const data = await readJson(join(dataDir, 'focus.json'), null)
  const queue = await readJson(inbox, [])
  const jobs = reviewInputs(data, Date.now()).map(input => ({ id: input.id, inputHash: hashInput(input), input }))
  const saved = [...(data?.reviews ?? []), ...queue]
  const done = job => saved.some(r => r.id === job.id && r.inputHash === job.inputHash)
  return { jobs, queue, done, pending: jobs.filter(job => !done(job)) }
}

if (domain === 'focus') {
  if (subcmd === 'precheck' || subcmd === 'pending') {
    const state = await loadFocus(await settingsNow())
    const pending = state?.pending ?? []
    if (subcmd === 'precheck') {
      console.log(JSON.stringify({pending:pending.length, ids:pending.map(j => j.id)}))
      if (!pending.length) process.exitCode = 1
    } else console.log(JSON.stringify({enabled:!!state, pending,
      instruction:'仅依据实测汇总写中文每日总结或每周复盘。前七天及观察基准不足时明确说明。缺失不是零，非完整日不作改善判断。结合目标给出一至两条具体建议，相关不代表因果。只返回 id、inputHash、summary 和 suggestions。'}))
  } else if (subcmd === 'save') {
    const response = checkReview(await queueInput())
    if (!existsSync(dataDir)) throw Error('尚未开启专注复盘')
    await withFileLock(inbox + '.submit', async () => {
      const state = await loadFocus(await settingsNow())
      if (!state) throw Error('请确认已开启本机接口和 Dot 专注复盘，并关闭隐私遮挡')
      const job = state.jobs.find(j => j.id === response.id && j.inputHash === response.inputHash)
      if (!job) throw Error('输入已变更或超出回填窗口，请重新查询 pending')
      const duplicate = state.done(job)
      if (!duplicate) {
        const queue = state.queue.filter(r => r.id !== job.id && state.jobs.some(j => j.id === r.id))
        queue.push(response)
        await writeAtomic(inbox, JSON.stringify(queue) + '\n', undefined, () => requireVisible('focus'))
      }
      console.log(JSON.stringify({ok:true,id:response.id,duplicate}))
    })
  } else throw Error('Usage: toolbox-ctl focus <precheck|pending|save [--json-file path]>')
} else if (domain === 'summary') {
  const today = todayDayKey()
  const todosDoc = await readJson(todosFile, { todos: [], plans: [], habits: [], memos: [] })
  const journalsDoc = await readJson(journalsFile, { reflectionTopics: [], entries: [] })
  const thoughtsDoc = await readJson(thoughtsFile, { thoughts: [] })
  const rewardsDoc = await readJson(rewardsFile, { ledger: [] })
  const mealsDoc = await readJson(mealsFile, { version: 1, records: [] })
  const dietDoc = await readJson(dietFile, { version: 1, recipes: [], items: [] })
  const articlesDoc = await readJson(articlesFile, { version: 1, articles: [], commands: [] })

  const activeTodos = (todosDoc.todos || []).filter(t => !t.deletedAt)
  const openTodos = activeTodos.filter(t => !t.done)
  const todayTodos = openTodos.filter(t => t.planScope === 'day' && t.planTarget && t.planTarget <= today)
  const activePlans = (todosDoc.plans || []).filter(p => !p.deletedAt && p.status !== 'archived')
  const leafPlans = activePlans.filter(p => p.parentId !== null)
  const stageCounts = { now: 0, next: 0, later: 0, draft: 0 }
  for (const p of leafPlans) {
    if (p.done || p.status === 'completed') continue
    if (p.stage === 'now') stageCounts.now++
    else if (p.stage === 'next') stageCounts.next++
    else if (p.stage === 'later') stageCounts.later++
    else stageCounts.draft++
  }
  const activeMeals = (mealsDoc.records || []).filter(m => m.deletedAt === null)
  const pendingMeals = activeMeals.filter(row => pendingMeal(row))
  const activeRecipes = (dietDoc.recipes || []).filter(r => r.deletedAt === null)
  const activeDietItems = (dietDoc.items || []).filter(i => i.deletedAt === null)
  const activeArticles = (articlesDoc.articles || []).filter(a => a.deletedAt === null)
  const balance = (rewardsDoc.ledger || []).filter(e => !e.revokedAt).reduce((s, e) => s + (e.pointsDelta || 0), 0)
  const openQuestions = (todosDoc.memos || []).filter(m => !m.deletedAt && !m.archived)

  console.log(JSON.stringify({
    today,
    dataDir,
    todos: {
      openTotal: openTodos.length,
      todayOrOverdue: todayTodos.map(t => ({ id: t.id, text: t.text, planTarget: t.planTarget })),
    },
    plans: {
      stageCounts,
      nowOverloaded: stageCounts.now > 5,
      stageFocus: todosDoc.stageFocus || null,
    },
    habits: (todosDoc.habits || []).filter(h => !h.deletedAt && !h.archived).map(h => ({
      id: h.id, name: h.name, frequencyKind: h.frequencyKind, reminderTime: h.reminderTime || null,
    })),
    meals: {
      total: activeMeals.length,
      pendingCount: pendingMeals.length,
      todayMeals: activeMeals.filter(m => m.dateKey === today).map(m => ({
        id: m.id, mealType: m.mealType, note: m.note, riskLevel: m.analysis?.riskLevel ?? null, summary: m.analysis?.summary ?? null,
      })),
    },
    dietGuide: {
      recipesCount: activeRecipes.length,
      ingredientsCount: activeDietItems.filter(i => i.kind === 'ingredient').length,
      seasoningsCount: activeDietItems.filter(i => i.kind === 'seasoning').length,
      minefieldsCount: activeDietItems.filter(i => i.kind === 'minefield').length,
    },
    reflections: {
      topics: (journalsDoc.reflectionTopics || []).filter(t => !t.deletedAt && !t.archived).map(t => t.name || t.title || ''),
      recentEntries: (journalsDoc.entries || []).filter(j => !j.deletedAt).slice(-10).map(j => ({
        dateKey: j.dateKey, topicId: j.topicId ?? null, title: j.title || '', length: (j.content || '').length,
      })),
    },
    thoughts: (thoughtsDoc.thoughts || []).filter(t => !t.deletedAt).map(t => ({ id: t.id, title: t.title, pinned: !!t.pinned })),
    pendingQuestions: openQuestions.map(m => ({ id: m.id, content: m.content })),
    articles: {
      total: activeArticles.length,
      unreadCount: activeArticles.filter(a => !a.read).length,
      items: activeArticles.map(a => ({ id: a.id, title: a.title, source: a.source, readingMinutes: a.readingMinutes, read: a.read })),
    },
    rewards: { balance },
  }, null, 2))
} else if (domain === 'todos') {
  const doc = await readJson(todosFile, { version: 6, todos: [], plans: [], habits: [] })
  const active = (doc.todos || []).filter(t => !t.deletedAt)
  if (subcmd === 'list') {
    const today = todayDayKey()
    let rows = active
    if (rest.includes('--today')) rows = rows.filter(t => !t.done && t.planScope === 'day' && t.planTarget && t.planTarget <= today)
    else if (rest.includes('--done')) rows = rows.filter(t => t.done)
    else if (!rest.includes('--all')) rows = rows.filter(t => !t.done)
    console.log(JSON.stringify(rows.map(t => ({ id: t.id, text: t.text, done: !!t.done, planScope: t.planScope, planTarget: t.planTarget })), null, 2))
  } else if (subcmd === 'add') {
    const text = (getFlag(rest, '--text') || '').trim()
    if (!text) throw Error('Usage: toolbox-ctl todos add --text "..." [--day YYYY-MM-DD]')
    const day = getFlag(rest, '--day') || todayDayKey()
    const now = Date.now()
    const item = {
      id: `todo_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      text,
      done: false,
      doneAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      planScope: 'day',
      planTarget: day,
    }
    doc.todos = [...(doc.todos || []), item]
    await writeAtomic(todosFile, JSON.stringify(doc, null, 2))
    console.log(JSON.stringify({ ok: true, todo: item }))
  } else if (subcmd === 'done') {
    const id = rest[0]
    const idx = (doc.todos || []).findIndex(t => t.id === id && !t.deletedAt)
    if (idx < 0) throw Error(`Todo not found: ${id}`)
    const now = Date.now()
    doc.todos[idx] = { ...doc.todos[idx], done: true, doneAt: now, updatedAt: Math.max(now, (doc.todos[idx].updatedAt || 0) + 1) }
    await writeAtomic(todosFile, JSON.stringify(doc, null, 2))
    console.log(JSON.stringify({ ok: true, id }))
  } else {
    throw Error('Usage: toolbox-ctl todos <list|add|done>')
  }
} else if (domain === 'plans') {
  const doc = await readJson(todosFile, { version: 1, todos: [], plans: [], habits: [] })
  const active = (doc.plans || []).filter(p => !p.deletedAt && p.status !== 'archived')
  if (subcmd === 'list') {
    const stage = getFlag(rest, '--stage')
    const rows = stage ? active.filter(p => (stage === 'draft' ? !p.stage : p.stage === stage)) : active
    console.log(JSON.stringify(rows.map(p => ({
      id: p.id, title: p.title, parentId: p.parentId, stage: p.stage || null, color: p.color || '', note: p.note || '',
    })), null, 2))
  } else if (subcmd === 'promote') {
    const [id, nextStage = 'later'] = rest
    const idx = (doc.plans || []).findIndex(p => p.id === id && !p.deletedAt)
    if (idx < 0) throw Error(`Plan not found: ${id}`)
    const now = Date.now()
    doc.plans[idx] = { ...doc.plans[idx], parentId: null, stage: nextStage, updatedAt: Math.max(now, (doc.plans[idx].updatedAt || 0) + 1) }
    await writeAtomic(todosFile, JSON.stringify(doc, null, 2))
    console.log(JSON.stringify({ ok: true, id, stage: nextStage, parentId: null }))
  } else if (subcmd === 'stage') {
    const [id, nextStage] = rest
    const idx = (doc.plans || []).findIndex(p => p.id === id && !p.deletedAt)
    if (idx < 0) throw Error(`Plan not found: ${id}`)
    const stage = nextStage === 'draft' ? null : nextStage
    if (stage !== null && !['now', 'next', 'later'].includes(stage)) throw Error('Stage must be now|next|later|draft')
    const now = Date.now()
    doc.plans[idx] = { ...doc.plans[idx], stage, updatedAt: Math.max(now, (doc.plans[idx].updatedAt || 0) + 1) }
    await writeAtomic(todosFile, JSON.stringify(doc, null, 2))
    console.log(JSON.stringify({ ok: true, id, stage }))
  } else {
    throw Error('Usage: toolbox-ctl plans <list|stage>')
  }
} else if (domain === 'meals') {
  if (subcmd === 'pending' || subcmd === 'save') await requireVisible('meals')
  const { doc, expected } = await snapshot(mealsFile, { version: 1, records: [] })
  if (doc.version !== 1 || !Array.isArray(doc.records)) throw Error('Invalid meals.json')
  if (subcmd === 'pending') {
    const includeUnknown = rest.includes('--include-unknown')
    const pending = doc.records
      .filter(row => pendingMeal(row, includeUnknown))
      .sort((a, b) => a.capturedAt - b.capturedAt)
      .map(r => ({
        id: r.id, inputHash: mealInput(r), dateKey: r.dateKey, mealType: r.mealType, capturedAt: r.capturedAt,
        note: r.note || '', photoPath: join(mealsDir, r.hash + '.jpg'), existingRisk: r.analysis?.riskLevel ?? null,
      }))
    if (rest.includes('--precheck')) {
      if (pending.length === 0) process.exit(1)
      console.log('pending=' + pending.length)
    } else console.log(JSON.stringify(pending, null, 2))
  } else if (subcmd === 'list') {
    const limit = Number(getFlag(rest, '--limit') || 20)
    const rows = doc.records.filter(r => r.deletedAt === null).sort((a, b) => b.capturedAt - a.capturedAt).slice(0, limit)
    console.log(JSON.stringify(rows, null, 2))
  } else if (subcmd === 'save') {
    const mealId = rest[0]
    if (!mealId) throw Error('Usage: toolbox-ctl meals save <mealId> [--json-file path]')
    const input = await queueInput()
    const riskLevel = String(input.riskLevel || '').trim().toLowerCase()
    if (!VALID_RISKS.has(riskLevel)) throw Error('riskLevel must be low|medium|high')
    const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
    const foods = Array.isArray(input.foods) ? input.foods.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean).slice(0, 20) : []
    if (!summary || !foods.length) throw Error('summary and non-empty foods are required')
    const idx = doc.records.findIndex(r => r.id === mealId && r.deletedAt === null)
    if (idx < 0) throw Error('餐次不存在或已删除')
    const rec = doc.records[idx]
    if (input.inputHash !== mealInput(rec)) throw Error('餐照或记录已变更，请重新查询 meals pending')
    const inputVersion = computeMealInputDigest(rec.hash, rec.note)
    const fields = {
      summary, foods, riskLevel,
      siboNotes: String(input.siboNotes || '').trim(),
      detailMarkdown: String(input.detailMarkdown || '').trim(),
    }
    if (!pendingMeal(rec, rest.includes('--include-unknown'))) {
      if (rec.analysis?.inputVersion === inputVersion && Object.entries(fields).every(([k,v]) =>
        JSON.stringify(rec.analysis[k]) === JSON.stringify(v))) {
        console.log(JSON.stringify({ ok: true, mealId, riskLevel, duplicate: true, analyzedAt: rec.analysis.analyzedAt }))
        process.exit(0)
      }
      throw Error('餐照不可用或已有分析，未覆盖现有记录')
    }
    const bytes = await readFile(join(mealsDir, rec.hash + '.jpg'))
    if (bytes.length > MAX_IMAGE_BYTES || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217 ||
      createHash('sha256').update(bytes).digest('hex') !== rec.hash) throw Error('餐照校验失败，请先同步原图')
    const now = Date.now()
    const analysis = {
      version: 1, mealId, dateKey: rec.dateKey, mealType: rec.mealType,
      analyzedAt: Math.max(now, (rec.analysis?.analyzedAt ?? 0) + 1),
      ...fields, confirmed: false, inputVersion,
    }
    doc.records[idx] = { ...rec, analysis, updatedAt: Math.max(now, rec.updatedAt + 1) }
    doc.records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(mealsFile, JSON.stringify(doc), expected, () => requireVisible('meals'))
    console.log(JSON.stringify({ ok: true, mealId, riskLevel, duplicate: false, analyzedAt: analysis.analyzedAt }))
  } else {
    throw Error('Usage: toolbox-ctl meals <pending|list|save>')
  }
} else if (domain === 'thoughts') {
  const doc = await readJson(thoughtsFile, { version: 1, thoughts: [] })
  const active = (doc.thoughts || []).filter(t => !t.deletedAt)
    .map(t => ({ ...t, ideas: (t.ideas || []).filter(i => !i.deletedAt).sort((a, b) => b.createdAt - a.createdAt) }))
  if (subcmd === 'list') {
    console.log(JSON.stringify(active.map(t => ({ id: t.id, title: t.title, pinned: !!t.pinned, updatedAt: t.updatedAt, ideaCount: t.ideas.length })), null, 2))
  } else if (subcmd === 'get') {
    const found = active.find(t => t.id === rest[0])
    if (!found) throw Error(`Thought not found: ${rest[0]}`)
    console.log(JSON.stringify(found, null, 2))
  } else if (subcmd === 'append') {
    const id = rest[0]
    const heading = (getFlag(rest, '--heading') || '').trim()
    const body = (getFlag(rest, '--body') || '').trim()
    const idx = (doc.thoughts || []).findIndex(t => t.id === id && !t.deletedAt)
    if (idx < 0) throw Error(`Thought not found: ${id}`)
    if (!heading) throw Error('Usage: toolbox-ctl thoughts append <id> --heading "..." --body "..."')
    const cur = doc.thoughts[idx]
    const chunk = body ? `## ${heading}\n${body}` : `## ${heading}`
    const nextContent = cur.content?.trimEnd() ? `${cur.content.trimEnd()}\n\n${chunk}` : chunk
    const now = Date.now()
    doc.thoughts[idx] = { ...cur, content: nextContent, contentAt: null, updatedAt: Math.max(now, (cur.updatedAt || 0) + 1) }
    await writeAtomic(thoughtsFile, JSON.stringify(doc, null, 2))
    console.log(JSON.stringify({ ok: true, id }))
  } else {
    throw Error('Usage: toolbox-ctl thoughts <list|get|append>')
  }
} else if (domain === 'reflections') {
  const doc = await readJson(journalsFile, { version: 1, reflectionTopics: [], entries: [] })
  const days = Number(getFlag(rest, '--days') || 7)
  const entries = (doc.entries || []).filter(j => !j.deletedAt).sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || '')).slice(0, days * 5)
  console.log(JSON.stringify({
    topics: (doc.reflectionTopics || []).filter(t => !t.deletedAt && !t.archived),
    recentEntries: entries,
  }, null, 2))
} else if (domain === 'diet' && ['import', 'restore', 'status', 'verify', 'unstage', 'prune-notices', 'prune-status', 'prune-verify', 'prune-unstage'].includes(subcmd)) {
  try {
    const { runDietImport } = await import('./diet-import.mjs')
    await runDietImport(subcmd, rest, dietFile)
  } catch (error) {
    const reason = error.code || error instanceof TypeError ? '请检查文件、字段类型及 Node 版本（需要 Node 24）' : error.message
    console.error(JSON.stringify({ ok: false, error: reason }))
    process.exitCode = 2
  }
} else if (domain === 'diet') {
  const { orderedNotices, portion } = await import('../plugins/todo/src/diet/shared.ts')
  await mkdir(dietDir, { recursive: true })
  const expected = existsSync(dietFile) ? await readFile(dietFile,'utf8') : null
  const doc = expected === null ? { version:1, recipes:[], items:[] } : JSON.parse(expected)
  if (doc.version !== 1 || !Array.isArray(doc.recipes) || !Array.isArray(doc.items)) throw Error('饮食文档格式无效')
  const splitList = s => (s || '').split(/[,，、\n]+/).map(x => x.trim()).filter(Boolean)
  if (subcmd === 'list') {
    console.log(JSON.stringify({
      recipes: doc.recipes.filter(r => r.deletedAt === null),
      ingredients: doc.items.filter(i => i.deletedAt === null && i.kind === 'ingredient'),
      seasonings: doc.items.filter(i => i.deletedAt === null && i.kind === 'seasoning'),
      notices: orderedNotices({ ...doc, notices: doc.notices ?? [] }),
      checks: doc.checks ?? [],
      minefields: doc.items.filter(i => i.deletedAt === null && i.kind === 'minefield'),
    }, null, 2))
  } else if (subcmd === 'add-recipe') {
    const name = (getFlag(rest, '--name') || '').trim()
    if (!name) throw Error('Usage: toolbox-ctl diet add-recipe --name "..." [--portion "..."] [--ingredients "a,b"] [--seasonings "a,b"] [--steps "..."] [--note "..."] [--safety safe|caution]')
    const now = Date.now()
    const row = {
      id: `rcp_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      name,
      mealTags: splitList(getFlag(rest, '--meals') || 'lunch,dinner').filter(t => ['breakfast', 'lunch', 'dinner', 'snack'].includes(t)),
      safety: getFlag(rest, '--safety') === 'caution' ? 'caution' : 'safe',
      safePortion: (getFlag(rest, '--portion') || '').trim(),
      ingredients: splitList(getFlag(rest, '--ingredients')),
      seasonings: splitList(getFlag(rest, '--seasonings')),
      steps: (getFlag(rest, '--steps') || '').trim(),
      note: (getFlag(rest, '--note') || '').trim(),
      pinned: rest.includes('--pinned'),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    doc.recipes.push(row)
    doc.recipes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(dietFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, recipe: row }))
  } else if (subcmd === 'add-item' || subcmd === 'add-minefield') {
    const name = (getFlag(rest, '--name') || '').trim()
    if (!name) throw Error(`Usage: toolbox-ctl diet ${subcmd} --name "..." [--kind ingredient|seasoning|minefield] [--category "..."] [--amount "..."] [--reaction "..."] [--severity high|medium|low] [--note "..."]`)
    const kind = subcmd === 'add-minefield' ? 'minefield' : (getFlag(rest, '--kind') || 'ingredient')
    const now = Date.now()
    const row = {
      id: `dit_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      kind: ['ingredient', 'seasoning', 'minefield'].includes(kind) ? kind : 'ingredient',
      name,
      category: (getFlag(rest, '--category') || '').trim(),
      safety: kind === 'minefield' ? 'avoid' : (getFlag(rest, '--safety') === 'caution' ? 'caution' : 'safe'),
      safeAmount: kind === 'minefield' ? (getFlag(rest, '--amount') || '').trim() : portion(getFlag(rest, '--amount') || ''),
      reaction: (getFlag(rest, '--reaction') || '').trim(),
      severity: ['high', 'medium', 'low'].includes(getFlag(rest, '--severity') || '') ? getFlag(rest, '--severity') : (kind === 'minefield' ? 'high' : 'low'),
      note: (getFlag(rest, '--note') || '').trim(),
      pinned: rest.includes('--pinned'),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    doc.items.push(row)
    doc.items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(dietFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, item: row }))
  } else {
    throw Error('Usage: toolbox-ctl diet <list|add-recipe|add-item|add-minefield|import|restore|status|verify|unstage>')
  }
} else if (domain === 'articles') {
  await mkdir(articlesDir, { recursive: true })
  const { doc, expected } = await articleSnapshot()

  if (subcmd === 'list') {
    let rows = doc.articles.filter(a => a.deletedAt === null)
    if (rest.includes('--unread')) rows = rows.filter(a => !a.read)
    if (rest.includes('--read')) rows = rows.filter(a => a.read)
    rows.sort((a, b) => Number(a.read) - Number(b.read) || b.createdAt - a.createdAt)
    console.log(JSON.stringify(rows.map(a => ({
      id: a.id, title: a.title, source: a.source, sourceUrl: a.sourceUrl,
      readingMinutes: a.readingMinutes, read: a.read, assetCount: (a.assets || []).length,
    })), null, 2))
  } else if (subcmd === 'add') {
    const jsonFile = getFlag(rest, '--json-file')
    const jsonArg = getFlag(rest, '--json')
    const mdFile = getFlag(rest, '--markdown-file')
    const upsert = rest.includes('--upsert')

    let payload
    if (jsonFile) {
      payload = JSON.parse(await readFile(jsonFile, 'utf8'))
    } else if (jsonArg) {
      payload = JSON.parse(jsonArg)
    } else if (getFlag(rest, '--title')) {
      const contentMarkdown = mdFile ? await readFile(mdFile, 'utf8') : (getFlag(rest, '--content') || await readStdin())
      payload = {
        title: getFlag(rest, '--title'),
        source: getFlag(rest, '--source') || '',
        sourceUrl: getFlag(rest, '--url') || '',
        contentMarkdown,
      }
    } else {
      payload = JSON.parse(await readStdin())
    }

    const saved = await addArticleRecord(doc, payload, { upsert })
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({
      ok: true,
      id: saved.id,
      title: saved.title,
      source: saved.source,
      readingMinutes: saved.readingMinutes,
      assets: saved.assets,
    }, null, 2))
  } else if (subcmd === 'import-x') {
    const xUrl = rest[0]
    if (!xUrl) throw Error('Usage: toolbox-ctl articles import-x <https://x.com/.../status/...> [--upsert]')
    const upsert = rest.includes('--upsert')
    const payload = await fetchXStatusPayload(xUrl)
    const saved = await addArticleRecord(doc, payload, { upsert })
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({
      ok: true,
      id: saved.id,
      title: saved.title,
      source: saved.source,
      sourceUrl: saved.sourceUrl,
      readingMinutes: saved.readingMinutes,
      assetsCount: saved.assets.length,
      assets: saved.assets,
      chars: saved.contentMarkdown.length,
    }, null, 2))
  } else if (subcmd === 'set-zh') {
    const id = rest[0]
    const idx = doc.articles.findIndex(a => a.id === id && a.deletedAt === null)
    if (idx < 0) throw Error(`Article not found: ${id}`)
    const titleZh = (getFlag(rest, '--title-zh') || '').trim()
    const mdFile = getFlag(rest, '--markdown-file')
    const rawZh = mdFile ? await readFile(mdFile, 'utf8') : (getFlag(rest, '--content') || await readStdin())
    const { markdown: contentMarkdownZh, assets: zhAssets } = await localizeMarkdownImages(rawZh.trim())
    const prev = doc.articles[idx]
    const now = Date.now()
    doc.articles[idx] = {
      ...prev,
      titleZh: titleZh || prev.titleZh || '',
      contentMarkdownZh,
      assets: [...new Set([...(prev.assets || []), ...zhAssets])],
      updatedAt: Math.max(now, prev.updatedAt + 1),
    }
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, id, titleZh: doc.articles[idx].titleZh, zhChars: contentMarkdownZh.length }))
  } else if (subcmd === 'read') {
    const [id, flag] = rest
    const idx = doc.articles.findIndex(a => a.id === id && a.deletedAt === null)
    if (idx < 0) throw Error(`Article not found: ${id}`)
    const read = flag !== 'false'
    const now = Date.now()
    doc.articles[idx] = { ...doc.articles[idx], read, updatedAt: Math.max(now, doc.articles[idx].updatedAt + 1) }
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, id, read }))
  } else if (subcmd === 'delete') {
    const id = rest[0]
    const idx = doc.articles.findIndex(a => a.id === id && a.deletedAt === null)
    if (idx < 0) throw Error(`Article not found: ${id}`)
    const now = Date.now()
    const stamp = Math.max(now, doc.articles[idx].updatedAt + 1)
    doc.articles[idx] = { ...doc.articles[idx], assets: [], updatedAt: stamp, deletedAt: stamp }
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, id }))
  } else {
    throw Error('Usage: toolbox-ctl articles <list|add|import-x|set-zh|read|delete>')
  }
} else if (domain === 'commands') {
  if (['pending', 'done', 'fail'].includes(subcmd)) await requireVisible('commands')
  if (subcmd === 'add') await mkdir(articlesDir, { recursive: true })
  const { doc, expected } = await articleSnapshot()

  if (subcmd === 'pending') {
    const pending = doc.commands
      .filter(c => c.deletedAt === null && c.status === 'pending')
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    if (rest.includes('--precheck')) {
      if (pending.length === 0) process.exit(1)
      console.log(JSON.stringify({ pending: pending.length, ids: pending.map(c => c.id) }))
    } else {
      console.log(JSON.stringify(pending.map(c => ({ ...c, inputHash: commandInput(c) })), null, 2))
    }
  } else if (subcmd === 'list') {
    const limit = Number(getFlag(rest, '--limit') || 20)
    const rows = doc.commands
      .filter(c => c.deletedAt === null)
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
    console.log(JSON.stringify(rows, null, 2))
  } else if (subcmd === 'add') {
    const url = (getFlag(rest, '--url') || '').trim()
    let instruction = (getFlag(rest, '--instruction') || '').replace(/\r\n?/g, '\n').trim()
    if (!instruction && url) instruction = '收录这个链接的内容到文章，英文请附带中文译文'
    if (!instruction) throw Error('Usage: toolbox-ctl commands add --instruction "..." [--url "..."]')
    const now = Date.now()
    const created = {
      id: `cmd_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      instruction,
      url,
      status: 'pending',
      result: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      deletedAt: null,
    }
    doc.version = 1
    doc.commands.push(created)
    doc.commands.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, command: created }))
  } else if (subcmd === 'done' || subcmd === 'fail') {
    const id = rest[0]
    if (!id) throw Error('Usage: toolbox-ctl commands done|fail <id> [--json-file path]')
    const idx = doc.commands.findIndex(c => c.id === id && c.deletedAt === null)
    if (idx < 0) throw Error('指令不存在或已撤回')
    const prev = doc.commands[idx]
    const input = rest.includes('--result')
      ? { inputHash: getFlag(rest, '--input-hash'), result: getFlag(rest, '--result') }
      : await queueInput()
    if (input.inputHash !== commandInput(prev)) throw Error('指令已变更，请重新查询 commands pending')
    const result = typeof input.result === 'string' ? input.result.replace(/\r\n?/g, '\n').trim() : ''
    if (!result) throw Error('请提供处理结果或失败原因')
    const status = subcmd === 'done' ? 'done' : 'failed'
    if (prev.status !== 'pending') {
      if (prev.status !== status || prev.result !== result) throw Error('指令已处理，未覆盖现有结果')
      console.log(JSON.stringify({ ok: true, id, status, duplicate: true }))
      process.exit(0)
    }
    let article
    if (input.article !== undefined) {
      if (status !== 'done') throw Error('失败的指令不能写入文章')
      const fields = ['title', 'source', 'sourceUrl', 'contentMarkdown', 'titleZh', 'contentMarkdownZh']
      if (!input.article || typeof input.article !== 'object' || Array.isArray(input.article) ||
          Object.entries(input.article).some(([k, v]) => !fields.includes(k) || typeof v !== 'string')) {
        throw Error('请提供有效的文字文章')
      }
      // Two computers can pick up the same synced command while offline. A
      // stable id lets the regular article merger keep just one copy.
      article = await addArticleRecord(doc, input.article, { commandHash: input.inputHash })
    }
    const stamp = Math.max(Date.now(), (prev.updatedAt || 0) + 1)
    doc.commands[idx] = { ...prev, status, result, updatedAt: stamp, completedAt: stamp }
    doc.version = 1
    doc.commands.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(articlesFile, JSON.stringify(doc), expected, () => requireVisible('commands'))
    console.log(JSON.stringify({ ok: true, id, status, duplicate: false, articleId: article?.id }))
  } else if (subcmd === 'delete') {
    const id = rest[0]
    if (!id) throw Error('Usage: toolbox-ctl commands delete <id>')
    const idx = doc.commands.findIndex(c => c.id === id && c.deletedAt === null)
    if (idx < 0) throw Error(`Command not found: ${id}`)
    const now = Date.now()
    const stamp = Math.max(now, (doc.commands[idx].updatedAt || 0) + 1)
    doc.commands[idx] = { ...doc.commands[idx], updatedAt: stamp, deletedAt: stamp }
    doc.version = 1
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, id }))
  } else {
    throw Error('Usage: toolbox-ctl commands <pending|list|add|done|fail|delete>')
  }
} else if (domain === 'links') {
  await mkdir(articlesDir, { recursive: true })
  const { doc, expected } = await articleSnapshot()
  if (subcmd === 'list') {
    const rows = doc.links.filter(l => l.deletedAt === null).sort((a, b) => b.createdAt - a.createdAt)
    console.log(JSON.stringify(rows, null, 2))
  } else if (subcmd === 'add') {
    const fromKind = (getFlag(rest, '--from-kind') || '').trim()
    const fromId = (getFlag(rest, '--from-id') || '').trim()
    const toKind = (getFlag(rest, '--to-kind') || '').trim()
    const toId = (getFlag(rest, '--to-id') || '').trim()
    const rel = (getFlag(rest, '--rel') || 'references').trim()
    const note = (getFlag(rest, '--note') || '').trim()
    if (!fromKind || !fromId || !toKind || !toId) {
      throw Error('Usage: toolbox-ctl links add --from-kind <k> --from-id <id> --to-kind <k> --to-id <id> [--rel references] [--note "..."]')
    }
    const now = Date.now()
    const created = {
      id: `lnk_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      fromKind, fromId, toKind, toId, rel, note,
      createdAt: now, updatedAt: now, deletedAt: null, ext: {},
    }
    doc.version = 1
    doc.links.push(created)
    doc.links.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, link: created }))
  } else if (subcmd === 'delete') {
    const id = rest[0]
    if (!id) throw Error('Usage: toolbox-ctl links delete <id>')
    const idx = doc.links.findIndex(l => l.id === id && l.deletedAt === null)
    if (idx < 0) throw Error(`Link not found: ${id}`)
    const stamp = Math.max(Date.now(), (doc.links[idx].updatedAt || 0) + 1)
    doc.links[idx] = { ...doc.links[idx], updatedAt: stamp, deletedAt: stamp }
    doc.version = 1
    await writeAtomic(articlesFile, JSON.stringify(doc), expected)
    console.log(JSON.stringify({ ok: true, id }))
  } else {
    throw Error('Usage: toolbox-ctl links <list|add|delete>')
  }
} else if (domain === 'precheck-all') {
  const settings = await settingsNow()
  const mealsDoc = visible(settings, 'meals') ? await readJson(mealsFile, { records: [] }) : null
  const articlesDoc = visible(settings, 'commands') ? await readJson(articlesFile, { commands: [] }) : null
  const pendingMeals = (mealsDoc?.records ?? []).filter(row => pendingMeal(row))
  const pendingCommands = (articlesDoc?.commands ?? []).filter(c => c.deletedAt === null && c.status === 'pending')
  if (subcmd === '--dot') {
    const focus = await loadFocus(settings)
    console.log(JSON.stringify({
      pendingMeals: pendingMeals.length,
      pendingCommands: pendingCommands.length,
      pendingFocus: focus?.pending.length ?? 0,
    }))
  } else {
    if (pendingMeals.length === 0 && pendingCommands.length === 0) {
      process.exit(1)
    }
    console.log(JSON.stringify({
      pendingMeals: pendingMeals.length,
      pendingCommands: pendingCommands.length,
      mealIds: pendingMeals.map(m => m.id),
      commandIds: pendingCommands.map(c => c.id),
    }))
  }
} else {
  console.error([
    'Usage: node toolbox-ctl.mjs <command> [args]',
    '  summary',
    '  diet prune-notices --file <selection.json> [--preview|--stage|--apply]',
    '  diet prune-status | prune-verify --file <selection.json> | prune-unstage --ticket <ticket>',
    '  precheck-all [--dot]',
    '  focus <precheck|pending|save [--json-file path]>',
    '  todos <list|add|done>',
    '  plans <list|stage|promote>',
    '  meals <pending|list|save>',
    '  diet <list|add-recipe|add-item|add-minefield|import|restore|status|verify|unstage>',
    '  reflections [--days 7]',
    '  thoughts <list|get|append>',
    '  articles <list|add|import-x|set-zh|read|delete>',
    '  commands <pending|list|add|done|fail|delete>',
  ].join('\n'))
  process.exit(2)
}
