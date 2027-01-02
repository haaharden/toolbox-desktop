import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const entryJs = resolve(root, 'workspace-v2-src/editor/index.tsx')
const entryCss = resolve(root, 'workspace-v2-src/editor/theme.css')
const outJs = resolve(root, 'workspace-v2/editor.js')
const outCss = resolve(root, 'workspace-v2/editor.css')

// 1. Inline ONLY the Chinese dictionary so unused BlockNote locales are omitted.
// 2. Stub @blocknote/core/emoji-data (emojiPicker is disabled; otherwise ~5.2 MB of
//    30-language Frimousse emoji tables are bundled into the offline app).
async function slimBlockNotePlugin() {
  const { zh } = await import('@blocknote/core/locales')
  const zhContents = `export const zh = ${JSON.stringify(zh)};\n`
  const emojiStub = `export async function searchEmojis() { return []; }\nexport async function loadFrimousseData() { return { locale: 'zh', emojis: [], categories: [] }; }\n`
  return {
    name: 'blocknote-offline-slim',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@blocknote\/core\/locales$/ }, () => ({
        path: 'zh-locale',
        namespace: 'bn-slim-locale',
      }))
      pluginBuild.onLoad({ filter: /.*/, namespace: 'bn-slim-locale' }, () => ({
        contents: zhContents,
        loader: 'js',
      }))
      pluginBuild.onResolve({ filter: /(?:^@blocknote\/core\/emoji-data$|emoji-data\.js$)/ }, () => ({
        path: 'emoji-data-stub',
        namespace: 'bn-slim-emoji',
      }))
      pluginBuild.onLoad({ filter: /.*/, namespace: 'bn-slim-emoji' }, () => ({
        contents: emojiStub,
        loader: 'js',
      }))
    },
  }
}

export async function buildEditor() {
  const slimPlugin = await slimBlockNotePlugin()
  await Promise.all([
    build({
      entryPoints: [entryJs],
      outfile: outJs,
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: ['chrome114'],
      jsx: 'automatic',
      minify: true,
      sourcemap: false,
      legalComments: 'none',
      loader: { '.css': 'empty' },
      plugins: [slimPlugin],
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    }),
    build({
      entryPoints: [entryCss],
      outfile: outCss,
      bundle: true,
      minify: true,
      sourcemap: false,
      legalComments: 'none',
    }),
  ])
  const [jsInfo, cssInfo] = await Promise.all([stat(outJs), stat(outCss)])
  return { out: outJs, css: outCss, size: jsInfo.size, cssSize: cssInfo.size }
}

if (process.argv[1] && (import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}` || process.argv[1].endsWith('build-editor.mjs'))) {
  const { size, cssSize } = await buildEditor()
  console.log(
    `Built workspace-v2/editor.js (${(size / 1024).toFixed(1)} KB) & editor.css (${(cssSize / 1024).toFixed(1)} KB)`,
  )
}
