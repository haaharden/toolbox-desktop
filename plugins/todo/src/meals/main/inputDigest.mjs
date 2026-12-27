import { createHash } from 'node:crypto'

export function computeMealInputDigest(photoHash, note) {
  const hashPart = String(photoHash || '').trim().toLowerCase()
  const notePart = String(note || '').replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ')
  return createHash('sha256').update(`${hashPart}\n${notePart}`, 'utf8').digest('hex')
}

export function pendingMealPhoto(row, includeUnknown = false) {
  return row.deletedAt === null && !row.fileStem?.startsWith('card-') &&
    (!row.analysis || (includeUnknown && !row.analysis.confirmed && row.analysis.riskLevel === 'unknown')) &&
    typeof row.hash === 'string' && /^[a-f0-9]{64}$/.test(row.hash)
}
