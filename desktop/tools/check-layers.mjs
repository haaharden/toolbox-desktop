#!/usr/bin/env node
import { globSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(process.argv[2] ?? resolve(import.meta.dirname, '..'))
const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile)
if (config.error) throw Error(config.error.messageText)
const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
if (errors.length) throw Error(ts.flattenDiagnosticMessageText(errors[0].messageText, '\n'))
// Resolve workspace entry points to source even without a node_modules workspace link.
options.paths = {
  '@toolbox/plugin-todo/main': ['./plugins/todo/src/main/index.ts'],
  '@toolbox/plugin-todo/ui': ['./plugins/todo/src/ui/index.tsx'],
  '@toolbox/plugin-todo/manifest': ['./plugins/todo/plugin.json'],
  ...options.paths,
}
const canonical = path => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase()
const cache = ts.createModuleResolutionCache(root, canonical, options)
const violations = []

function classify(path) {
  if (path === 'workspace-v2/model.js') return 'workspaceModel'
  if (path.startsWith('packages/sdk/src/')) return 'sdk'
  if (path.startsWith('packages/ui/src/')) return 'sharedUI'
  if (path.startsWith('apps/host/src/')) {
    const file = path.slice('apps/host/src/'.length)
    if (file.startsWith('main/')) return 'hostMain'
    if (file.startsWith('renderer/')) return 'renderer'
    if (['bridge.ts', 'environment.d.ts'].includes(file)) return 'bridge'
    if (/^(preload|workspacePreload|focusHudPreload|guardPromptPreload|healthPromptPreload)\.ts$/.test(file)) return 'preload'
  }
  if (!path.startsWith('plugins/todo/src/')) return
  const file = path.slice('plugins/todo/src/'.length)
  if (file === 'main/index.ts') return 'assembly'
  if (['model.ts', 'dates.ts', 'points.ts', 'capture.ts'].includes(file)) return 'contracts'
  if (/^(core|contracts|domain|coordinators|infrastructure)\//.test(file)) return file.split('/')[0]
  const local = file.replace(/^(articles|diet|meals|symptoms)\//, '')
  if (local !== file && local === 'shared.ts') return 'contracts'
  if (local.startsWith('main/')) return 'service'
  if (local.startsWith('ui/')) return 'ui'
}

const allowed = {
  sdk: ['sdk'],
  sharedUI: ['sdk', 'sharedUI'],
  bridge: ['sdk', 'bridge'],
  preload: ['sdk', 'bridge', 'preload'],
  workspaceModel: [],
  hostMain: ['sdk', 'bridge', 'hostMain', 'workspaceModel'],
  renderer: ['sdk', 'bridge', 'sharedUI', 'renderer'],
  core: ['sdk', 'core'],
  contracts: ['sdk', 'core', 'contracts'],
  domain: ['sdk', 'core', 'contracts', 'domain'],
  infrastructure: ['core', 'infrastructure'],
  service: ['sdk', 'core', 'contracts', 'domain', 'infrastructure', 'service'],
  coordinators: ['sdk', 'core', 'contracts', 'domain', 'service', 'coordinators'],
  ui: ['sdk', 'core', 'contracts', 'domain', 'sharedUI', 'ui'],
  assembly: ['sdk', 'core', 'contracts', 'domain', 'service', 'coordinators', 'assembly'],
}
const registries = new Map([
  ['apps/host/src/main/registry.ts', 'plugins/todo/src/main/index.ts'],
  ['apps/host/src/renderer/registry.ts', 'plugins/todo/src/ui/index.tsx'],
])
const feature = path => path.match(/^plugins\/todo\/src\/(articles|diet|meals|symptoms)\//)?.[1] ?? 'todo'

function banned(layer, spec) {
  if (spec.startsWith('node:') || isBuiltin(spec)) return !['infrastructure', 'service', 'coordinators', 'assembly', 'hostMain', 'preload'].includes(layer)
  if (/^electron(\/|$)/.test(spec)) return !['hostMain', 'preload'].includes(layer)
  if (/^@toolbox\/ui(\/|$)/.test(spec)) return !allowed[layer]?.includes('sharedUI')
  if (/^(react|react-dom)(\/|$)/.test(spec)) return !['ui', 'sharedUI', 'renderer', 'sdk'].includes(layer)
  return false
}

function imports(file) {
  const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest)
  const specs = new Set()
  function visit(node) {
    let arg
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) arg = node.moduleSpecifier
    else if (ts.isExternalModuleReference(node)) arg = node.expression
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) arg = node.argument.literal
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) arg = node.arguments[0]
    if (arg && ts.isStringLiteralLike(arg)) specs.add(arg.text)
    else if (arg) violations.push(`[nonliteral] ${file} -> ${arg.getText(source)}`)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return specs
}

// Tarjan: report each cyclic component once, including same-layer and self edges.
function checkCycles(graph) {
  const index = new Map(), low = new Map(), active = new Set()
  const stack = []
  function visit(file) {
    low.set(file, index.size)
    index.set(file, index.size)
    stack.push(file)
    active.add(file)
    for (const next of graph.get(file)) {
      if (!index.has(next)) {
        visit(next)
        low.set(file, Math.min(low.get(file), low.get(next)))
      } else if (active.has(next)) low.set(file, Math.min(low.get(file), index.get(next)))
    }
    if (low.get(file) !== index.get(file)) return
    const group = []
    do {
      const member = stack.pop()
      active.delete(member)
      group.push(member)
    } while (group.at(-1) !== file)
    if (group.length > 1 || graph.get(file).has(file)) violations.push(`[cycle] ${group.sort().join(', ')}`)
  }
  for (const file of graph.keys()) if (!index.has(file)) visit(file)
}

const files = globSync(['{plugins,apps,packages}/*/src/**/*.{ts,tsx,mts,cts,mjs,cjs,js,jsx}','workspace-v2/model.js'], { cwd: root })
  .map(path => path.replaceAll('\\', '/')).sort()
if (!files.length) throw Error('No production sources found')
const paths = new Map(files.map(file => [canonical(file), file]))
const graph = new Map(files.map(file => [file, new Set()]))
for (const file of files) {
  const layer = classify(file)
  if (!layer) violations.push(`[unclassified] ${file}`)
  const absolute = resolve(root, file)
  for (const spec of imports(file)) {
    // Vite inlines skill instructions as plain text. Check the asset exists and stays inside the skill.
    if (layer === 'ui' && spec.startsWith('.') && spec.endsWith('.txt?raw')) {
      const asset = resolve(dirname(absolute), spec.slice(0, -4))
      const path = relative(root, asset).replaceAll('\\', '/')
      if (/^skills\/[^/]+\/assets\/.*\.txt$/.test(path) && ts.sys.fileExists(asset)) continue
    }
    const { resolvedModule } = ts.resolveModuleName(spec, absolute, options, ts.sys, cache)
    const resolved = resolvedModule && relative(root, resolvedModule.resolvedFileName).replaceAll('\\', '/')
    const target = resolved && paths.get(canonical(resolved))
    if (!target) {
      if (resolved && !resolvedModule.isExternalLibraryImport && /\.[mc]?[jt]sx?$/.test(resolved)) {
        violations.push(`[outside graph] ${file} -> ${resolved}`)
      } else if (banned(layer, spec)) violations.push(`[${layer}] ${file} 不允许引入外部依赖 "${spec}"`)
      else if (!resolvedModule && (spec.startsWith('.') || spec.startsWith('@toolbox/')) && !/\.(css|json)$/.test(spec)) {
        violations.push(`[unresolved] ${file} -> ${spec}`)
      }
      continue
    }
    graph.get(file).add(target)
    const dest = classify(target)
    if (!allowed[layer]?.includes(dest) && registries.get(file) !== target) {
      violations.push(`[${layer} -> ${dest}] 违反单向分层: ${file} -> ${target}`)
    }
    if (layer === 'service' && dest === 'service' && feature(file) !== feature(target)) {
      violations.push(`[cross-feature] ${file} -> ${target}`)
    }
  }
}
checkCycles(graph)
if (violations.length) {
  console.error(`Layer check FAILED with ${violations.length} violation(s):`)
  for (const v of violations) console.error('  - ' + v)
  process.exitCode = 1
} else console.log(`Layer check PASSED (${files.length} files scanned, 0 violations)`)
