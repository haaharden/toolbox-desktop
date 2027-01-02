#!/usr/bin/env node
import { globSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { relative, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(process.argv[2] ?? resolve(import.meta.dirname, '..'))
const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile)
if (config.error) throw Error(config.error.messageText)
const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
if (errors.length) throw Error(ts.flattenDiagnosticMessageText(errors[0].messageText, '\n'))
const canonical = path => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase()
const cache = ts.createModuleResolutionCache(root, canonical, options)
const violations = []

function classify(path) {
  if (path === 'workspace-v2/model.js') return 'workspaceModel'
  if (path.startsWith('workspace-v2-src/editor/')) return 'editorSrc'
  if (path.startsWith('apps/host/src/')) {
    const file = path.slice('apps/host/src/'.length)
    if (file === 'main/index.ts') return 'bootstrap'
    if (file.startsWith('main/')) return 'hostMain'
    if (file === 'workspacePreload.ts') return 'preload'
  }
}

const allowed = {
  bootstrap: ['bootstrap', 'hostMain'],
  preload: ['preload'],
  workspaceModel: [],
  editorSrc: ['editorSrc'],
  hostMain: ['hostMain', 'workspaceModel'],
}

function banned(layer, spec) {
  if (spec.startsWith('node:') || isBuiltin(spec)) return !['bootstrap', 'hostMain', 'preload'].includes(layer)
  if (/^electron(\/|$)/.test(spec)) return !['bootstrap', 'hostMain', 'preload'].includes(layer)
  if (/^(react|react-dom)(\/|$)/.test(spec)) return layer !== 'editorSrc'
  return false
}

function imports(file, layer) {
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
    else if (arg && !(layer === 'bootstrap' && node.expression?.kind === ts.SyntaxKind.ImportKeyword)) {
      violations.push(`[nonliteral] ${file} -> ${arg.getText(source)}`)
    }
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

const files = globSync(['apps/*/src/**/*.{ts,tsx,mts,cts,mjs,cjs,js,jsx}', 'workspace-v2-src/**/*.{ts,tsx}', 'workspace-v2/model.js'], { cwd: root })
  .map(path => path.replaceAll('\\', '/')).sort()
if (!files.length) throw Error('No production sources found')
const paths = new Map(files.map(file => [canonical(file), file]))
const graph = new Map(files.map(file => [file, new Set()]))
for (const file of files) {
  const layer = classify(file)
  if (!layer) violations.push(`[unclassified] ${file}`)
  const absolute = resolve(root, file)
  for (const spec of imports(file, layer)) {
    const { resolvedModule } = ts.resolveModuleName(spec, absolute, options, ts.sys, cache)
    const resolved = resolvedModule && relative(root, resolvedModule.resolvedFileName).replaceAll('\\', '/')
    const target = resolved && paths.get(canonical(resolved))
    if (!target) {
      if (resolved && !resolvedModule.isExternalLibraryImport && /\.[mc]?[jt]sx?$/.test(resolved)) {
        violations.push(`[outside graph] ${file} -> ${resolved}`)
      } else if (banned(layer, spec)) violations.push(`[${layer}] ${file} 不允许引入外部依赖 "${spec}"`)
      else if (!resolvedModule && spec.startsWith('.') && !/\.(css|json)$/.test(spec)) {
        violations.push(`[unresolved] ${file} -> ${spec}`)
      }
      continue
    }
    graph.get(file).add(target)
    const dest = classify(target)
    if (!allowed[layer]?.includes(dest)) {
      violations.push(`[${layer} -> ${dest}] 违反单向分层: ${file} -> ${target}`)
    }
  }
}
checkCycles(graph)
if (violations.length) {
  console.error(`Layer check FAILED with ${violations.length} violation(s):`)
  for (const v of violations) console.error('  - ' + v)
  process.exitCode = 1
} else console.log(`Layer check PASSED (${files.length} files scanned, 0 violations)`)
