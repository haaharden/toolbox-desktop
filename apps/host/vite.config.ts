import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  plugins: [tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: { outDir: resolve(import.meta.dirname, 'dist/renderer'), emptyOutDir: true },
})
