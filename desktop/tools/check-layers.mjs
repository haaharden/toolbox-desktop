#!/usr/bin/env node
/**
 * Build-time unidirectional layer guard for Toolbox Desktop (inspired by xt_layers.cmake).
 * Enforces strict inward dependencies and blocks reverse imports before TypeScript compilation.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, posix, relative, resolve } from 'node:path'

const desktopRoot = resolve(import.meta.dirname, '..')
const todoSrc = resolve(desktopRoot, 'plugins/todo/src')

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|mts|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

function classify(relPosix) {
  if (relPosix.startsWith('core/')) return 'core'
  if (relPosix === 'model.ts' || relPosix === 'dates.ts' || relPosix === 'points.ts' || relPosix === 'capture.ts') return 'contracts'
  if (relPosix.endsWith('/shared.ts') || relPosix.startsWith('contracts/')) return 'contracts'
  if (relPosix.startsWith('domain/')) return 'domain'
  if (relPosix.startsWith('coordinators/')) return 'coordinators'
  if (relPosix.startsWith('ui/') || relPosix.includes('/ui/')) return 'ui'
  if (relPosix === 'main/index.ts') return 'assembly'
  if (relPosix.startsWith('main/') || relPosix.includes('/main/')) return 'service'
  return 'other'
}

function featureOf(relPosix) {
  const parts = relPosix.split('/')
  if (['articles', 'diet', 'meals', 'symptoms'].includes(parts[0])) return parts[0]
  return 'todo'
}

const allowedDeps = {
  core: new Set(['core']),
  contracts: new Set(['core', 'contracts']),
  domain: new Set(['core', 'contracts', 'domain']),
  service: new Set(['core', 'contracts', 'domain', 'service']),
  coordinators: new Set(['core', 'contracts', 'domain', 'service', 'coordinators']),
  ui: new Set(['core', 'contracts', 'domain', 'ui']),
  assembly: new Set(['core', 'contracts', 'domain', 'service', 'coordinators', 'assembly']),
  other: new Set(['core', 'contracts', 'domain', 'service', 'coordinators', 'ui', 'assembly', 'other']),
}

const bannedExternal = {
  core: /^(electron|react|react-dom|@toolbox\/ui|node:)(\/|$)/,
  contracts: /^(electron|react|react-dom|@toolbox\/ui|node:)(\/|$)/,
  domain: /^(electron|react|react-dom|@toolbox\/ui|node:)(\/|$)/,
  service: /^(electron|react|react-dom|@toolbox\/ui)(\/|$)/,
  coordinators: /^(electron|react|react-dom|@toolbox\/ui)(\/|$)/,
  ui: /^(electron|node:)(\/|$)?/,
}

const importRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

function resolveInternal(fromFile, spec) {
  if (!spec.startsWith('.')) return null
  const base = resolve(dirname(fromFile), spec)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
  ]
  for (const c of candidates) {
    try {
      if (statSync(c).isFile()) return c
    } catch { /* ignore */ }
  }
  return null
}

const files = walk(todoSrc)
const violations = []
const layerEdges = new Map()

for (const file of files) {
  const rel = relative(todoSrc, file).replaceAll('\\', '/')
  const srcLayer = classify(rel)
  const srcFeature = featureOf(rel)
  const text = readFileSync(file, 'utf8')

  for (const match of text.matchAll(importRe)) {
    const spec = match[1] ?? match[2]
    if (!spec) continue

    const extBan = bannedExternal[srcLayer]
    if (!spec.startsWith('.') && extBan && extBan.test(spec)) {
      violations.push(`[${srcLayer}] ${rel} 不允许引入外部依赖 "${spec}"`)
      continue
    }

    const resolved = resolveInternal(file, spec)
    if (!resolved || !resolved.startsWith(todoSrc)) continue

    const targetRel = relative(todoSrc, resolved).replaceAll('\\', '/')
    const dstLayer = classify(targetRel)
    const dstFeature = featureOf(targetRel)

    if (!allowedDeps[srcLayer].has(dstLayer)) {
      violations.push(`[${srcLayer} -> ${dstLayer}] 违反单向分层: ${rel} 引用了 ${targetRel}`)
    }

    // Isolated feature modules (articles/diet/meals) service layers must not cross-import another feature's service layer
    if (srcLayer === 'service' && dstLayer === 'service' && srcFeature !== dstFeature) {
      violations.push(`[cross-feature] ${srcFeature} 业务层不得直接引用 ${dstFeature} 业务层: ${rel} -> ${targetRel}`)
    }

    if (srcLayer !== dstLayer) {
      const set = layerEdges.get(srcLayer) ?? new Set()
      set.add(dstLayer)
      layerEdges.set(srcLayer, set)
    }
  }
}

if (violations.length > 0) {
  console.error(`Layer check FAILED with ${violations.length} violation(s):`)
  for (const v of violations) console.error('  - ' + v)
  process.exit(1)
}

console.log(`Layer check PASSED (${files.length} files scanned, 0 violations)`)
