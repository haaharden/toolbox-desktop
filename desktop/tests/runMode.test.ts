import { expect, it } from 'vitest'
import { runMode } from '../apps/host/src/main/runMode'

it('keeps automatic checks offscreen even with screenshots or a manual trial argument', () => {
  for (const flag of ['--toolbox-smoke', '--check-demo']) {
    expect(runMode([flag], { TOOLBOX_SMOKE_SCREENSHOT_DIR: 'frames' })).toEqual({ silent: true, isolated: true })
    expect(runMode([flag, '--manual-trial'], {})).toEqual({ silent: true, isolated: true })
  }
  expect(runMode([], { NODE_ENV: 'test' }).silent).toBe(true)
  expect(runMode(['--toolbox-smoke', '--native-windows'], {})).toEqual({ silent: false, isolated: true })
  expect(runMode(['--manual-trial'], {})).toEqual({ silent: false, isolated: true })
  expect(runMode([], {})).toEqual({ silent: false, isolated: false })
})
