import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkReview, reviewInputs } from '../core/focusReview.mjs'
import type { FocusData } from '../model'

// The external writer owns only this inbox. It never rewrites a live timer,
// history, permissions or journal while the app is completing a transaction.
export async function importFocusReviews(directory:string, data:FocusData, now:number) {
  const raw = await readFile(join(directory,'focus-ai.json'),'utf8').catch(() => undefined)
  if (!raw) return
  const queued:unknown = JSON.parse(raw)
  if (!Array.isArray(queued)) return
  const hashes = new Map(reviewInputs(data,now).map(input =>
    [input.id, createHash('sha256').update(JSON.stringify(input)).digest('hex')]))
  for (const row of queued) {
    try {
      const checked = checkReview(row)
      if (hashes.get(checked.id) !== checked.inputHash) continue
      const prior = data.reviews.find(r => r.id === checked.id)
      if (prior?.inputHash === checked.inputHash) continue
      const next = { ...checked, updatedAt:Math.max(now,(prior?.updatedAt ?? 0)+1) }
      if (prior) Object.assign(prior,next)
      else data.reviews.push(next)
    } catch { /* Ignore a malformed response without blocking other days. */ }
  }
}
