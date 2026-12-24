export function formatLedgerDetail(detail: string): string {
  const trimmed = detail.trim()
  if (!trimmed) return ''
  if (!trimmed.startsWith('{')) return trimmed
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    const parts: string[] = []
    if (typeof parsed.content === 'string' && parsed.content.trim()) {
      parts.push(parsed.content.trim())
    }
    if (parsed.globalUnlock === true && typeof parsed.durationMinutes === 'number' && parsed.durationMinutes > 0) {
      parts.push(`全局免打扰 ${parsed.durationMinutes} 分钟`)
    }
    if (parsed.oneOff === true) parts.push('一次性兑换')
    return parts.join(' · ')
  } catch {
    return trimmed
  }
}
