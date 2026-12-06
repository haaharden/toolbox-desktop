// Fixed field order and UTF-8, without whitespace. Signatures are base64 ASN.1 DER.
export function canonicalPayload({ id, version, minHostApi, size, sha256 }) {
  return JSON.stringify({ id, version, minHostApi, size, sha256 })
}

export function validVersion(version) {
  return typeof version === 'string' && version.length <= 100
    && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-z0-9-]+(?:\.[a-z0-9-]+)*)?(?:\+[a-z0-9-]+(?:\.[a-z0-9-]+)*)?$/i.test(version)
}

/** @param {string} a @param {string} b */
export function compareSemver(a, b) {
  const parts = version => {
    const [release, prerelease] = version.split('+', 1)[0].split(/-(.*)/s)
    return [...release.split('.'), ...(prerelease?.split('.') ?? [])]
  }
  const left = parts(a), right = parts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const l = left[index], r = right[index]
    if (l === r) continue
    if (l === undefined) return index === 3 ? 1 : -1
    if (r === undefined) return index === 3 ? -1 : 1
    const ln = /^\d+$/.test(l), rn = /^\d+$/.test(r)
    if (ln !== rn) return ln ? -1 : 1
    if (ln) {
      const difference = BigInt(l) - BigInt(r)
      if (difference !== 0n) return difference < 0n ? -1 : 1
    } else return l < r ? -1 : 1
  }
  return 0
}

export function validIdentity(value) {
  return value && typeof value.id === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(value.id)
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(value.id)
    && validVersion(value.version)
    && Number.isSafeInteger(value.minHostApi) && value.minHostApi > 0
}

export function safeBundlePath(path) {
  return typeof path === 'string' && path.length <= 240 && path.split('/').every(segment =>
    /^[a-z0-9_@+.()-][a-z0-9_@+.() -]*$/i.test(segment) && !/[. ]$/.test(segment)
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(segment))
}

export function validPluginMetadata({ name, shortLabel, icon, accentColor, order, githubRepo, activateOnStartup }) {
  return typeof name === 'string' && name.trim() && name.length <= 120
    && typeof shortLabel === 'string' && shortLabel.trim() && shortLabel.length <= 16
    && typeof icon === 'string' && icon.trim() && icon.length <= 16_384
    && typeof accentColor === 'string' && /^#[a-f0-9]{6}$/i.test(accentColor)
    && Number.isSafeInteger(order) && (githubRepo === undefined || typeof githubRepo === 'string')
    && (activateOnStartup === undefined || typeof activateOnStartup === 'boolean')
}

export function validEntry(entry) {
  return safeBundlePath(entry) && !entry.includes('/') && entry.endsWith('.mjs')
}

export function isP256(key) {
  return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
}

export const MAX_BUNDLE_SIZE = 64 * 1024 * 1024
export const MAX_UNPACKED_SIZE = 128 * 1024 * 1024
export const MAX_ENTRIES = 2048
export const PLUGIN_STYLES = 'assets/toolbox-utilities.css'
