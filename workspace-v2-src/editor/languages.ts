import { createLowlight } from 'lowlight'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import ini from 'highlight.js/lib/languages/ini'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import makefile from 'highlight.js/lib/languages/makefile'
import markdown from 'highlight.js/lib/languages/markdown'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

export const CODE_LANGUAGES: Array<{ id: string; label: string }> = [
  { id: 'plaintext', label: '纯文本' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'bash', label: 'Shell / Bash' },
  { id: 'rust', label: 'Rust' },
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
  { id: 'xml', label: 'HTML / XML' },
  { id: 'css', label: 'CSS' },
  { id: 'sql', label: 'SQL' },
  { id: 'makefile', label: 'Makefile' },
  { id: 'ini', label: 'INI / Kconfig' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'diff', label: 'Diff' },
]

export const lowlight = createLowlight({
  plaintext,
  c,
  cpp,
  python,
  javascript,
  typescript,
  bash,
  rust,
  json,
  yaml,
  xml,
  css,
  sql,
  makefile,
  ini,
  markdown,
  diff,
})

lowlight.registerAlias({
  bash: ['sh', 'shell', 'zsh'],
  cpp: ['cc', 'cxx', 'hpp', 'c++'],
  c: ['h'],
  javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts'],
  python: ['py'],
  rust: ['rs'],
  xml: ['html', 'htm', 'svg'],
  yaml: ['yml'],
  markdown: ['md'],
  makefile: ['mk', 'make'],
  ini: ['toml', 'conf', 'cfg', 'kconfig'],
  plaintext: ['text', 'txt'],
})
