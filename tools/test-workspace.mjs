import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import electron from 'electron'

// Exercise the packaged JS, context-isolated bridge and the actual production
// entrypoint. Every process path points into a disposable synthetic profile.
const profile = await mkdtemp(join(tmpdir(),'v2-'))
const native = process.argv.includes('--native-windows')
const env = {
  ...process.env, USERPROFILE:profile, HOME:profile, TEMP:profile, TMP:profile,
  APPDATA:join(profile,'Roaming'), LOCALAPPDATA:join(profile,'Local'), NODE_ENV:'test',
}
delete env.ELECTRON_RUN_AS_NODE
try {
  const {stdout,stderr} = await promisify(execFile)(electron,[
    '--disable-gpu-shader-disk-cache','--noerrdialogs','--disable-breakpad','--force-device-scale-factor=1','--user-data-dir=' + profile,
    resolve('tests/fixtures/workspaceSmoke.mjs'),'--toolbox-smoke',...(native ? ['--native-windows'] : []),
  ],{env,timeout:45000,windowsHide:true})
  if (stderr) process.stderr.write(stderr)
  process.stdout.write(stdout)
  if (!stdout.includes('Toolbox workspace verified')) throw Error('Incomplete workspace smoke')
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout)
  if (error.stderr) process.stderr.write(error.stderr)
  throw error
} finally {
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:200})
}
