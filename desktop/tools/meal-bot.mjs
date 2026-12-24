#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const mealsDir = process.env.TOOLBOX_MEALS_DIR || join(process.env.APPDATA || '', 'ToolboxNext', 'plugins', 'todo', 'data', 'meals')
const mealsFile = join(mealsDir, 'meals.json')
const validRisks = new Set(['low', 'medium', 'high'])

function computeMealInputDigest(photoHash, note) {
  const hashPart = String(photoHash || '').trim().toLowerCase()
  const notePart = String(note || '').replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ')
  return createHash('sha256').update(`${hashPart}\n${notePart}`, 'utf8').digest('hex')
}

async function loadMeals() {
  const raw = await readFile(mealsFile, 'utf8')
  const doc = JSON.parse(raw)
  if (!doc || doc.version !== 1 || !Array.isArray(doc.records)) throw Error('Invalid meals.json')
  return doc
}

async function writeAtomic(path, body) {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, body, { encoding: 'utf8', flush: true })
    for (let i = 0; ; i++) {
      try { await rename(temp, path); return }
      catch (err) {
        if (i >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(err?.code ?? '')) throw err
        await delay(20 * 2 ** i)
      }
    }
  } finally {
    await rm(temp, { force: true })
  }
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const [, , cmd, ...args] = process.argv

if (cmd === 'pending') {
  const precheck = args.includes('--precheck')
  const includeUnknown = args.includes('--include-unknown')
  if (!existsSync(mealsFile)) {
    if (precheck) process.exit(1)
    console.log('[]')
    process.exit(0)
  }
  const doc = await loadMeals()
  const pending = doc.records
    .filter(r => r.deletedAt === null && !r.fileStem?.startsWith('card-') && r.hash && existsSync(join(mealsDir, `${r.hash}.jpg`)) &&
      (!r.analysis || (includeUnknown && r.analysis.riskLevel === 'unknown')))
    .sort((a, b) => a.capturedAt - b.capturedAt)
    .map(r => ({
      id: r.id,
      dateKey: r.dateKey,
      mealType: r.mealType,
      capturedAt: r.capturedAt,
      note: r.note || '',
      photoPath: join(mealsDir, `${r.hash}.jpg`),
      existingRisk: r.analysis?.riskLevel ?? null,
    }))
  if (precheck) {
    if (pending.length === 0) process.exit(1)
    console.log(`pending=${pending.length}`)
    process.exit(0)
  }
  console.log(JSON.stringify(pending, null, 2))
} else if (cmd === 'save') {
  const mealId = args[0]
  if (!mealId) throw Error('Usage: node meal-bot.mjs save <mealId> < analysis.json')
  const jsonIdx = args.indexOf('--json')
  const rawInput = jsonIdx >= 0 ? args[jsonIdx + 1] : await readStdin()
  const input = JSON.parse(rawInput)
  const riskLevel = String(input.riskLevel || '').trim().toLowerCase()
  if (!validRisks.has(riskLevel)) throw Error(`riskLevel must be low|medium|high, got: ${riskLevel}`)
  const summary = String(input.summary || '').trim()
  const siboNotes = String(input.siboNotes || '').trim()
  const detailMarkdown = String(input.detailMarkdown || '').trim()
  const foods = Array.isArray(input.foods) ? input.foods.map(v => String(v).trim()).filter(Boolean).slice(0, 20) : []
  if (!summary || foods.length === 0) throw Error('summary and non-empty foods are required')

  const doc = await loadMeals()
  const idx = doc.records.findIndex(r => r.id === mealId && r.deletedAt === null)
  if (idx < 0) throw Error(`Active meal not found: ${mealId}`)
  const rec = doc.records[idx]
  if (!rec.hash || rec.fileStem?.startsWith('card-')) throw Error('请先补充餐照')
  const now = Date.now()
  const analysis = {
    version: 1,
    mealId: rec.id,
    dateKey: rec.dateKey,
    mealType: rec.mealType,
    analyzedAt: Math.max(now, (rec.analysis?.analyzedAt ?? 0) + 1),
    summary,
    foods,
    riskLevel,
    siboNotes,
    detailMarkdown,
    confirmed: rec.analysis?.confirmed === true,
    inputVersion: computeMealInputDigest(rec.hash, rec.note),
  }
  doc.records[idx] = { ...rec, analysis, updatedAt: Math.max(now, rec.updatedAt + 1) }
  doc.records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  await writeAtomic(mealsFile, JSON.stringify(doc))
  console.log(JSON.stringify({ ok: true, mealId: rec.id, riskLevel, analyzedAt: analysis.analyzedAt }))
} else {
  console.error('Usage:\n  node meal-bot.mjs pending [--precheck] [--include-unknown]\n  node meal-bot.mjs save <mealId> [--json <payload>]')
  process.exit(2)
}
