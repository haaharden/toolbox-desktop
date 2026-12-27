import { running } from '../../contracts/focus'
import { enumOf } from '../../model'
import type { Settings } from '../../model'
import { rolloverFocus, stopFocus } from '../focus'
import { roundCommand } from '../focusRounds'
import type { FocusRpcPort } from '../servicePorts'
import { args, fields } from './helpers'

export function focusHandlers(service: FocusRpcPort) {
  return {
    state: () => structuredClone(service.view()),
    openCloud: () => service.openCloud(),
    focusRound: (value: unknown) => service.change((docs, settings, now) => roundCommand(docs, settings, now, value, service.zone)),
    focusConnected: () => service.focusConnected(),
    showFocusHud: () => service.showFocusHud(),
    standaloneFocus: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value), tracker = settings.focusTracker
      rolloverFocus(tracker, now, service.zone)
      switch (enumOf('start', 'stop')(p.action)) {
        case 'start':
          if (running(docs.focus, now)) throw Error('请先结束当前计时')
          tracker.runningStartedAt ??= now
          tracker.sessionStartedAt ??= tracker.runningStartedAt
          break
        case 'stop': stopFocus(tracker, now); break
      }
      return tracker
    }),
    configure: (value: unknown) => {
      const p = args(value)
      return service.configure(fields(p, ['showDone', 'tasksFolded', 'lifeOnly', 'reflectionReminderTime', 'dotDriveEnabled', 'dotEnabled']) as Partial<Settings>)
    },
    sync: () => service.syncNow(),
  }
}
