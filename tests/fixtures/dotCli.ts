import { execFile } from 'node:child_process'
import { expect } from 'vitest'

export const token = 'ab'.repeat(32)

export function invoke(dir: string | { APPDATA: string }, input: string | Buffer, ...args: string[]) {
  const profile = typeof dir === 'string' ? { TOOLBOX_DATA_DIR: dir } : { TOOLBOX_DATA_DIR: '', ...dir }
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = execFile(process.execPath, ['tools/toolbox-dot.mjs', ...args], {
      env: { ...process.env, ...profile }, windowsHide: true, timeout: 8_000,
    }, (error, stdout, stderr) => {
      try {
        expect(stderr).toBe('')
        expect(stdout).not.toContain(token)
        const result = JSON.parse(stdout)
        expect(error?.code ?? 0).toBe(result.ok ? 0 : 1)
        resolve(result)
      } catch (err) {
        reject(err)
      }
    })
    child.stdin!.end(input)
  })
}
