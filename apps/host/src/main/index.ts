import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'
import {
  confirmHealthyBoot,
  failBootAttempt,
  pruneObsoleteBundles,
  selectBootBundle,
  SHELL_ABI,
} from './bundle'
import { registerSchemes } from './protocols'
import { isolated, silent } from './runMode'
import type { LaunchRuntime } from './types'

interface AppModule {
  launch: (runtime?: LaunchRuntime) => Promise<unknown>
}

const RELAUNCH_FLAG = '--toolbox-relaunch'
const shellDist = import.meta.dirname

// Keep both the profile and the single-instance lock separate from earlier installations.
const profile = isolated && process.env.TOOLBOX_TEST_PROFILE
  ? process.env.TOOLBOX_TEST_PROFILE
  : isolated
    ? mkdtempSync(join(tmpdir(), 'toolbox-test-'))
    : join(app.getPath('appData'), 'ToolboxNext')
mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)

if (!isolated) app.setAppUserModelId('com.self.toolbox.next')
// Use hardware GPU acceleration in interactive sessions; keep software rendering in offscreen tests.
if (silent || process.env.TOOLBOX_DISABLE_GPU === '1') app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
registerSchemes()

async function acquireSingleInstanceLock(): Promise<boolean> {
  if (app.requestSingleInstanceLock()) return true
  if (!process.argv.includes(RELAUNCH_FLAG)) return false
  // Wait briefly for the previous process to finish exiting after a lightweight relaunch.
  for (let i = 0; i < 20; i++) {
    await sleep(100)
    if (app.requestSingleInstanceLock()) return true
  }
  return false
}

function requestRelaunch() {
  const args = process.argv.slice(1).filter(arg => arg !== RELAUNCH_FLAG)
  args.push(RELAUNCH_FLAG)
  app.relaunch({ args })
}

const loadAppModule = (specifier: string) => import(specifier) as Promise<AppModule>

async function boot() {
  if (!await acquireSingleInstanceLock()) {
    app.quit()
    return
  }
  const shellVersion = isolated && process.env.TOOLBOX_TEST_SHELL_VERSION
    ? process.env.TOOLBOX_TEST_SHELL_VERSION
    : app.getVersion()
  const publicKeyPem = isolated && process.env.TOOLBOX_TEST_PUBLIC_KEY_FILE
    ? readFileSync(process.env.TOOLBOX_TEST_PUBLIC_KEY_FILE, 'utf8')
    : undefined
  const bundleRoot = join(profile, 'bundles')

  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = selectBootBundle(bundleRoot, { shellVersion, shellAbi: SHELL_ABI, publicKeyPem })
    if (candidate.source === 'hot') {
      try {
        const mod = await loadAppModule(pathToFileURL(join(candidate.dir, 'app.mjs')).href)
        if (typeof mod.launch !== 'function') throw new Error('Hot bundle missing launch() export')
        await mod.launch({
          dist: candidate.dir,
          shellDist,
          appVersion: candidate.version,
          shellVersion,
          shellAbi: SHELL_ABI,
          bundleRoot,
          bundleSource: 'hot',
          allowedRendererFiles: candidate.allowedRendererFiles,
          bootstrapped: true,
          onHealthy: () => confirmHealthyBoot(bundleRoot, candidate.version, candidate.role),
          requestRelaunch,
        })
        return
      } catch (error) {
        console.error(`Hot bundle ${candidate.version} (${candidate.role}) failed to boot, rolling back:`, error)
        failBootAttempt(bundleRoot, candidate.version, candidate.role)
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.destroy()
        }
        continue
      }
    }

    const builtin = await loadAppModule('./app.mjs')
    await builtin.launch({
      dist: shellDist,
      shellDist,
      appVersion: shellVersion,
      shellVersion,
      shellAbi: SHELL_ABI,
      bundleRoot,
      bundleSource: 'builtin',
      bootstrapped: true,
      onHealthy: candidate.pruneObsolete ? () => { void pruneObsoleteBundles(bundleRoot) } : undefined,
      requestRelaunch,
    })
    return
  }
  throw new Error('Exhausted bundle boot attempts')
}

void boot().catch(error => {
  console.error(error)
  app.exit(1)
})
