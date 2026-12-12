import { execFile } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import electron from 'electron'

const root = await mkdtemp(join(process.env.CLOUD_EVIDENCE || tmpdir(), 'drive-smoke-'))
console.log(root)
await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'toolbox-drive-smoke', main: 'main.mjs' }))
await build({ entryPoints: ['tests/fixtures/electronDriveSmoke.ts'], platform: 'node', format: 'esm', target: 'node24',
  bundle: true, external: ['electron'], outfile: join(root, 'main.mjs'), plugins: [{ name: 'synthetic-auth', setup(builder) {
    builder.onResolve({ filter: /^\.\/google$/ }, () => ({ path: 'google', namespace: 'fixture' }))
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
      let pending = true
      export function authorize(ctx, signal) {
        if (!pending) return { refreshToken: 'synthetic' }
        pending = false
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('cancel'))))
      }
      export const refreshToken = () => ({ access_token: 'synthetic' })`
    }))
  } }] })
const env = { ...process.env, CLOUD_EVIDENCE: root, NODE_ENV: 'test', USERPROFILE: root, APPDATA: join(root, 'Roaming'),
  LOCALAPPDATA: join(root, 'Local'), TOOLBOX_DISABLE_DEFAULT_VAULT: '1', TOOLBOX_DISABLE_OS_NOTIFICATIONS: '1' }
const result = await promisify(execFile)(electron, [root, '--toolbox-smoke'], { env, timeout: 45000 })
console.log(result.stdout)
