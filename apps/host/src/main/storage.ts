import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { SecretAccess } from '@toolbox/sdk'
import { validIdentity } from '../../../../tools/bundle-format.mjs'

export function validPluginId(id: unknown): id is string {
  // Reuse the bundle identity rules for namespaces that only have an ID.
  return validIdentity({ id, version: '0.0.0', minHostApi: 1 })
}

export function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export async function writeAtomic(file: string, data: string | Buffer) {
  await mkdir(dirname(file), { recursive: true })
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(file, 'utf8')) as T }
  catch (error) {
    if (missing(error)) return fallback
    throw error
  }
}

export interface SecretCipher {
  isEncryptionAvailable(): boolean | Promise<boolean>
  encryptString(value: string): Buffer | Promise<Buffer>
  decryptString(value: Buffer): string | Promise<string>
}

export class SecretStore {
  constructor(private readonly root: string, private readonly cipher: SecretCipher) {}

  forPlugin(id: string): SecretAccess {
    if (!validPluginId(id)) throw new Error('Invalid secret namespace')
    const file = (key: string) => {
      if (typeof key !== 'string' || !key.length) throw new Error('Expected a secret key')
      return join(this.root, id, createHash('sha256').update(key).digest('hex'))
    }
    const requireEncryption = async () => {
      if (!(await this.cipher.isEncryptionAvailable())) throw new Error('系统凭证加密不可用')
    }
    return {
      get: async key => {
        const bytes = await readFile(file(key)).catch(error => {
          if (!missing(error)) throw error
        })
        if (!bytes) return undefined
        await requireEncryption()
        return this.cipher.decryptString(bytes)
      },
      set: async (key, value) => {
        await requireEncryption()
        await writeAtomic(file(key), await this.cipher.encryptString(value))
      },
      delete: async key => { await rm(file(key), { force: true }) },
    }
  }
}
