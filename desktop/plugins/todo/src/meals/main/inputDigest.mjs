import { createHash } from 'node:crypto'

export function computeMealInputDigest(photoHash, note) {
  const hashPart = String(photoHash || '').trim().toLowerCase()
  const notePart = String(note || '').replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ')
  return createHash('sha256').update(`${hashPart}\n${notePart}`, 'utf8').digest('hex')
}
