import { build } from 'esbuild'

const options = {
  bundle: true, platform: 'node', target: 'node24', external: ['electron', 'yauzl'], sourcemap: true,
}
await Promise.all([
  build({ ...options, entryPoints: ['apps/host/src/main/index.ts'], outfile: 'apps/host/dist/main.mjs', format: 'esm', loader: { '.pem': 'text' } }),
  build({ ...options, entryPoints: ['apps/host/src/preload.ts'], outfile: 'apps/host/dist/preload.cjs', format: 'cjs' }),
])
